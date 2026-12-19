import { Component } from "./Component.js";
import { Mat4 } from "./Math/Mat4.js";
import { ReadOwnerPosition, WriteOwnerPosition } from "./ComponentOwner.js";

/**
 * Stores 2D position, rotation and scale and can mirror them onto its owner.
 */
export class TransformComponent extends Component {
    // The attached owner's position is canonical. Accessors never keep a second live copy.
    get x() { return this.syncOwner && this.owner ? (this.owner.position?.x ?? this.owner.x ?? 0) : this._x; }
    set x(value) {
        this._x = value;
        if (this.syncOwner && this.owner) {
            if (this.owner.position) this.owner.position.x = value;
            else this.owner.x = value;
        }
    }
    get y() { return this.syncOwner && this.owner ? (this.owner.position?.y ?? this.owner.y ?? 0) : this._y; }
    set y(value) {
        this._y = value;
        if (this.syncOwner && this.owner) {
            if (this.owner.position) this.owner.position.y = value;
            else this.owner.y = value;
        }
    }
    constructor({
        x = null,
        y = null,
        rotation = 0,
        scaleX = 1,
        scaleY = 1,
        syncOwner = true,
        parent = null,
        renderTransform = false,
        inheritScale = true,
    } = {}) {
        super();
        this.x = x ?? 0;
        this.y = y ?? 0;
        this.rotation = rotation;
        this.scaleX = scaleX;
        this.scaleY = scaleY;
        this.syncOwner = syncOwner;
        this.renderTransform = renderTransform;
        /** True (default): the parent's full transform applies. False: its scale only spaces this node (Mat4.attachRigid). */
        this.inheritScale = inheritScale;
        this.SetParent(parent);
        this.hasInitialPosition = x !== null || y !== null;
    }

    OnAttach(owner) {
        const initialX = this._x;
        const initialY = this._y;
        super.OnAttach(owner);
        if (!this.syncOwner) return;

        if (!this.hasInitialPosition) {
            const pos = ReadOwnerPosition(owner);
            this.x = pos.x;
            this.y = pos.y;
            return;
        }

        WriteOwnerPosition(owner, initialX, initialY);
    }

    OnDetach() {
        this._x = this.x;
        this._y = this.y;
        super.OnDetach();
    }

    SetPosition(x, y) {
        this.x = x;
        this.y = y;
        if (this.syncOwner) WriteOwnerPosition(this.owner, this.x, this.y);
        return this;
    }

    Translate(dx, dy) {
        return this.SetPosition(this.x + dx, this.y + dy);
    }

    /** Links the local transform to another 2D transform. */
    SetParent(parent = null) {
        for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
            if (ancestor === this) throw new RangeError("A transform cannot parent itself or an ancestor.");
        }
        this.parent = parent;
        return this;
    }

    GetMatrix() {
        const local = Mat4.create();
        Mat4.translate(local, local, [this.x, this.y, 0]);
        Mat4.rotateZ(local, local, this.rotation);
        Mat4.scale(local, local, [this.scaleX, this.scaleY, 1]);
        if (!this.parent) return local;
        return this.inheritScale ? Mat4.multiply(local, this.parent.GetMatrix(), local) : Mat4.attachRigid(local, this.parent.GetMatrix(), local);
    }

    /** Adapts legacy drawing at owner.x/y to this node's local transform. */
    DrawWithTransform(context, draw) {
        const m = this.GetMatrix();
        context.save();
        try {
            context.transform(m[0], m[1], m[4], m[5], m[12], m[13]);
            context.translate(-this.x, -this.y);
            draw();
        } finally {
            context.restore();
        }
    }

    CopyFromOwner() {
        const pos = ReadOwnerPosition(this.owner);
        this.x = pos.x;
        this.y = pos.y;
        return this;
    }

    ApplyToOwner() {
        WriteOwnerPosition(this.owner, this.x, this.y);
        return this;
    }
}
