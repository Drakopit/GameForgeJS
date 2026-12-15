import { SkeletonPose } from './SkeletonPose.js';
import { CpuSkinDeformer } from './CpuSkinDeformer.js';
import { CpuMorphDeformer } from './CpuMorphDeformer.js';
import { GpuSkin } from './GpuSkin.js';
import { SampleTrack, SampleWeights } from './ClipSampler.js';
import { BoneRig } from './BoneRig.js';

/**
 * glTF skeletal playback. Owns the pose per Model3D instance and skins its meshes either on the
 * GPU (`skinning: "gpu"`: only the joint palette is computed per pose and WebGL3DRenderer blends
 * vertices in its vertex shader; geometry stays shared) or on the CPU (`"cpu"`, the default:
 * deformed geometry per instance, renderer independent). Supports TRS tracks with LINEAR/STEP
 * interpolation.
 * Animation libraries must use matching node names, parent names and rest poses;
 * this is compatible-rig binding, not arbitrary animation retargeting.
 *
 * Morph targets (glTF blend shapes, `part.morphTargets` from ModelLoader) are applied on the CPU,
 * before skinning, in the instance's private geometry: both the color and the shadow pass draw
 * that stream. A mesh with morph targets always uses `CpuSkinDeformer`, even with
 * `skinning: "gpu"`, because the GPU skinning shader has no morph stage yet; meshes without
 * targets keep the requested path. Weights start at the glTF `mesh.weights` defaults, can be set
 * with `SetMorphWeight`, and are animated by `weights` channels (LINEAR, STEP, CUBICSPLINE). A
 * clip that animates a node's weights takes precedence over the weights set by `SetMorphWeight`
 * on that node while it plays; other nodes keep the set weights. Weights are recomputed from the
 * clip time on every `Seek`, so seeking is deterministic.
 *
 * Its `pose` is also what an `AnimationMixer` (ANI-01) writes: keyframe clips on
 * `bones/<node>.translation|rotation|scale` and `morph/<node>` paths, and glTF clips converted by
 * `AnimationClip.FromGltf`, blended with layers and bone masks. `rig` (BoneRig) adds IK
 * constraints and bone sockets, applied by `ApplyPose` after the pose and before skinning.
 */
export class SkeletalAnimator {
    /** Skinning used when the constructor is given none: "cpu" or "gpu". */
    static defaultSkinning = 'cpu';

    /**
     * @param {Model3D} model - Model built by ModelMeshFactory (with glTF node metadata).
     * @param {Object} [options]
     * @param {"cpu"|"gpu"} [options.skinning=SkeletalAnimator.defaultSkinning] - Where vertices are
     *   skinned (meshes with morph targets are always deformed on the CPU).
     */
    constructor(model, { skinning = SkeletalAnimator.defaultSkinning } = {}) {
        if (!model.sourceAsset?.nodes?.length) throw new Error('SkeletalAnimator requires a model with glTF node metadata.');
        if (skinning !== 'cpu' && skinning !== 'gpu') throw new RangeError('SkeletalAnimator skinning must be "cpu" or "gpu".');
        this.model = model;
        this.skinning = skinning;
        this.pose = new SkeletonPose(model.sourceAsset.nodes);
        /** IK constraints and sockets on this pose (see BoneRig). */
        this.rig = new BoneRig(this.pose);
        /** Morph weight state per mesh node index: { node, nodeName, names, defaults, base, weights, deformers }. */
        this.morphs = new Map();
        const Skin = skinning === 'gpu' ? GpuSkin : CpuSkinDeformer;
        this.deformers = model.meshes.filter(mesh => mesh.modelPart.skin || mesh.modelPart.morphTargets?.length).map(mesh => {
            const part = mesh.modelPart;
            if (!part.morphTargets?.length) return new Skin(mesh);
            const morph = this.#morphState(part);
            const deformer = part.skin ? new CpuSkinDeformer(mesh, morph.weights) : new CpuMorphDeformer(mesh, morph.weights);
            morph.deformers.push(deformer);
            return deformer;
        });
        this.clips = new Map();
        this.current = null;
        this.time = 0;
        this.loop = true;
        this.finished = false;
        this.ApplyPose();
    }

    #morphState(part) {
        if (!part.node) throw new Error('Morph targets require a mesh node.');
        let state = this.morphs.get(part.node.index);
        const names = part.morphTargetNames ?? part.morphTargets.map((target, index) => target.name ?? `target_${index}`);
        if (!state) {
            const defaults = Float32Array.from(part.morphWeights ?? new Float32Array(names.length));
            if (defaults.length !== names.length) throw new Error('Morph weights must match the morph targets.');
            state = { node: part.node.index, nodeName: part.node.name, names, defaults, base: defaults.slice(), weights: defaults.slice(), deformers: [] };
            this.morphs.set(part.node.index, state);
        } else if (state.names.length !== names.length) {
            throw new Error('Every primitive of a mesh must have the same number of morph targets.');
        }
        return state;
    }

    /** Bind one clip from the model itself or a compatible loaded animation asset. */
    AddClip(name, source = this.model.sourceAsset, clipName = name) {
        const clip = source.animations.find(animation => animation.name === clipName);
        if (!clip) throw new Error(`Animation clip '${clipName}' was not found.`);
        const names = new Map(this.pose.nodes.map(node => [node.name, node]));
        if (names.size !== this.pose.nodes.length) throw new Error('Animation binding requires unique node names.');
        const sourceParents = new Map();
        if (new Set(source.nodes.map(node => node.name)).size !== source.nodes.length) {
            throw new Error('Animation library requires unique node names.');
        }
        for (const node of source.nodes) for (const child of node.children) sourceParents.set(child, node);
        const channels = clip.channels.map(channel => {
            const original = source.nodes[channel.target.node];
            const node = names.get(original?.name);
            if (channel.target.path === 'weights') return this.#bindWeights(clip, channel, node, original, clipName);
            if (!node || node.matrix || original.matrix) throw new Error(`Unsupported animation target '${original?.name}'.`);
            if (!['translation', 'rotation', 'scale'].includes(channel.target.path)) {
                throw new Error(`Unsupported animation path '${channel.target.path}'.`);
            }
            ValidateBinding(node, original, this.pose, sourceParents);
            const sampler = clip.samplers[channel.sampler];
            const size = channel.target.path === 'rotation' ? 4 : 3;
            if (!sampler || !['LINEAR', 'STEP'].includes(sampler.interpolation)
                || !sampler.input.length || sampler.output.length !== sampler.input.length * size) {
                throw new Error(`Unsupported animation sampler in '${clipName}'.`);
            }
            ValidateKeys(sampler, clipName);
            if (channel.target.path === 'rotation') {
                for (let offset = 0; offset < sampler.output.length; offset += 4) {
                    const length = Math.hypot(...sampler.output.slice(offset, offset + 4));
                    if (Math.abs(length - 1) > 0.001) throw new Error(`Invalid rotation quaternion in '${clipName}'.`);
                }
            }
            return { node: node.index, path: channel.target.path, sampler };
        });
        const duration = Math.max(0, ...channels.map(channel => channel.sampler.input.at(-1)));
        this.clips.set(name, { name, duration, channels });
        return this;
    }

    /**
     * A `weights` channel: binds to the mesh node of the same name, which must have as many morph
     * targets as the track has weights per key. Weights do not move the node, so only the name is
     * matched (no rest-pose check).
     */
    #bindWeights(clip, channel, node, original, clipName) {
        const morph = node ? this.morphs.get(node.index) : null;
        if (!morph) throw new Error(`Animation target '${original?.name}' has no morph targets.`);
        const sampler = clip.samplers[channel.sampler];
        const count = morph.names.length;
        const size = sampler?.interpolation === 'CUBICSPLINE' ? count * 3 : count;
        if (!sampler || !['LINEAR', 'STEP', 'CUBICSPLINE'].includes(sampler.interpolation)
            || !sampler.input.length || sampler.output.length !== sampler.input.length * size) {
            throw new Error(`Unsupported animation sampler in '${clipName}'.`);
        }
        ValidateKeys(sampler, clipName);
        return { node: node.index, path: 'weights', sampler, morph };
    }

    /** Select a clip without restarting it on repeated calls for the same name. */
    Play(name, { loop = true, restart = false } = {}) {
        const clip = this.clips.get(name);
        if (!clip) throw new Error(`Animation '${name}' is not registered.`);
        if (this.current === clip && !restart) return;
        this.current = clip;
        this.loop = loop;
        this.Seek(0);
    }

    Update(dt) {
        if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Animation delta must be finite and nonnegative.');
        if (this.current && !this.finished) this.Seek(this.time + dt);
    }

    /** Sample a clip at an explicit time, useful for combat-timeline synchronization. */
    Seek(time) {
        if (!Number.isFinite(time) || time < 0) throw new RangeError('Animation time must be finite and nonnegative.');
        if (!this.current) return;
        const duration = this.current.duration;
        this.time = this.loop && duration > 0 ? time % duration : Math.min(time, duration);
        this.finished = !this.loop && time >= duration;
        this.pose.Reset();
        for (const morph of this.morphs.values()) morph.weights.set(morph.base);
        for (const channel of this.current.channels) {
            if (channel.path === 'weights') SampleWeights(channel.sampler, channel.morph.names.length, this.time, channel.morph.weights);
            else this.pose.local[channel.node][channel.path] = SampleTrack(channel.sampler, channel.path, this.time);
        }
        this.ApplyPose();
    }

    /**
     * Sets a morph target weight (glTF `mesh.weights` semantics: 0 = base shape, 1 = full target).
     * While the current clip animates a node's weights, the clip wins on that node; the value set
     * here is kept and used again once a clip without that track plays (or none).
     * @param {string|number} target - Target name (`mesh.extras.targetNames`) or index.
     * @param {number} weight - Finite weight (values outside 0..1 extrapolate the target).
     * @param {Object} [options]
     * @param {string|null} [options.node=null] - Mesh node name; by default every morphed node with
     *   that target.
     * @returns {SkeletalAnimator} This animator.
     */
    SetMorphWeight(target, weight, { node = null } = {}) {
        if (!Number.isFinite(weight)) throw new RangeError('Morph weight must be finite.');
        const changed = [];
        for (const morph of this.#morphTargets(target, node)) {
            morph.state.base[morph.index] = weight;
            if (this.current?.channels.some(channel => channel.path === 'weights' && channel.morph === morph.state)) continue;
            if (morph.state.weights[morph.index] === weight) continue;
            morph.state.weights[morph.index] = weight;
            changed.push(morph.state);
        }
        for (const state of new Set(changed)) for (const deformer of state.deformers) deformer.Apply(this.pose);
        return this;
    }

    /**
     * The current (displayed) weight of a morph target: the clip's value when it animates the node.
     * @param {string|number} target - Target name or index.
     * @param {Object} [options]
     * @param {string|null} [options.node=null] - Mesh node name; by default the first match.
     * @returns {number} The weight.
     */
    GetMorphWeight(target, { node = null } = {}) {
        const [morph] = this.#morphTargets(target, node);
        return morph.state.weights[morph.index];
    }

    /** Restores every morph weight set by `SetMorphWeight` to the glTF `mesh.weights` defaults. */
    ResetMorphWeights() {
        for (const morph of this.morphs.values()) morph.base.set(morph.defaults);
        if (this.current) this.Seek(this.time);
        else {
            for (const morph of this.morphs.values()) morph.weights.set(morph.base);
            this.ApplyPose();
        }
        return this;
    }

    /** Names of the morph targets per mesh node name. */
    GetMorphTargets() {
        return [...this.morphs.values()].map(morph => ({ node: morph.nodeName, targets: [...morph.names] }));
    }

    #morphTargets(target, node) {
        const found = [];
        for (const state of this.morphs.values()) {
            if (node != null && state.nodeName !== node) continue;
            const index = typeof target === 'number' ? target : state.names.indexOf(target);
            if (Number.isInteger(index) && index >= 0 && index < state.names.length) found.push({ state, index });
        }
        if (!found.length) throw new Error(`Morph target '${target}' was not found${node != null ? ` on '${node}'` : ''}.`);
        return found;
    }

    /** Node names and parents (bone masks of an AnimationMixer). */
    BoneHierarchy() {
        return this.pose.nodes.map((node, index) => ({ name: node.name, parent: this.pose.parents[index] >= 0 ? this.pose.nodes[this.pose.parents[index]].name : null }));
    }

    /**
     * Attaches an object to a node (socket: it follows the node, see BoneRig.AttachToBone). The
     * object's transform parent should be the model's root, like the model's meshes.
     * @param {string} bone @param {any} object @param {ArrayLike<number>|null} [offset]
     */
    AttachToBone(bone, object, offset = null) {
        this.rig.AttachToBone(bone, object, offset);
        this.rig.UpdateSockets();
        return this;
    }

    /** Adds an IK constraint (see BoneRig). @param {import('./BoneRig.js').BoneConstraint} constraint */
    AddConstraint(constraint) {
        this.rig.AddConstraint(constraint);
        this.ApplyPose();
        return this;
    }

    ApplyPose() {
        this.pose.UpdateWorld();
        this.rig.Solve();
        for (const mesh of this.model.meshes) {
            if (mesh.modelPart.node) mesh.transform.matrix = this.pose.world[mesh.modelPart.node.index];
        }
        for (const deformer of this.deformers) deformer.Apply(this.pose);
        this.rig.UpdateSockets();
    }
}

function ValidateKeys(sampler, clipName) {
    for (let index = 0; index < sampler.input.length; index++) {
        const time = sampler.input[index];
        if (!Number.isFinite(time) || time < 0 || (index > 0 && time <= sampler.input[index - 1])) {
            throw new Error(`Invalid keyframe times in '${clipName}'.`);
        }
    }
    if (!sampler.output.every(Number.isFinite)) throw new Error(`Invalid keyframe values in '${clipName}'.`);
}

function ValidateBinding(node, source, pose, sourceParents) {
    while (node || source) {
        if (!node || !source || node.name !== source.name) throw new Error('Incompatible animation parent hierarchy.');
        if (node.matrix || source.matrix) throw new Error(`Matrix-node animation binding is unsupported: '${node.name}'.`);
        for (const field of ['translation', 'rotation', 'scale']) {
            if (node[field].some((value, index) => Math.abs(value - source[field][index]) > 0.0001)) {
                throw new Error(`Incompatible rest pose for '${node.name}'.`);
            }
        }
        node = pose.nodes[pose.parents[node.index]];
        source = sourceParents.get(source.index);
    }
}
