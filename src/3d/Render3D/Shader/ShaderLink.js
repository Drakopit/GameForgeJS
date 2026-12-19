/** Internal two-phase link. The renderer queues independent programs before checking any result. */
export class ShaderLink {
    constructor(gl, vertexSource, fragmentSource, label) {
        this.gl = gl;
        this.label = label;
        try {
            this.vertex = gl.createShader(gl.VERTEX_SHADER);
            this.fragment = gl.createShader(gl.FRAGMENT_SHADER);
            this.program = gl.createProgram();
            if (!this.vertex || !this.fragment || !this.program) throw new Error(`${label}: cannot allocate shader program`);
            gl.shaderSource(this.vertex, vertexSource);
            gl.compileShader(this.vertex);
            gl.shaderSource(this.fragment, fragmentSource);
            gl.compileShader(this.fragment);
            gl.attachShader(this.program, this.vertex);
            gl.attachShader(this.program, this.fragment);
            gl.linkProgram(this.program);
        } catch (error) {
            this.Dispose();
            throw error;
        }
    }

    Finish() {
        const { gl, program } = this;
        try {
            if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
                this.program = null; // ownership passes to Shader
                return program;
            }
            if (gl.isContextLost?.()) throw new Error(`${this.label}: WebGL context lost`);
            for (const stage of [this.vertex, this.fragment]) {
                if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) {
                    throw new Error(`${this.label}: shader compile failed: ${gl.getShaderInfoLog(stage)}`);
                }
            }
            throw new Error(`${this.label}: program link failed: ${gl.getProgramInfoLog(program)}`);
        } finally {
            this.Dispose();
        }
    }

    /** A context can outlive its renderer. Let ANGLE finish polling the link before deletion. */
    Cancel(completionStatus) {
        const { gl, program } = this;
        if (program && completionStatus && typeof requestAnimationFrame === "function") {
            this.program = null;
            const release = () => {
                if (gl.isContextLost()) return;
                if (gl.getProgramParameter(program, completionStatus)) gl.deleteProgram(program);
                else requestAnimationFrame(release);
            };
            requestAnimationFrame(release);
        }
        this.Dispose();
    }

    Dispose() {
        const gl = this.gl;
        if (this.vertex) gl.deleteShader(this.vertex);
        if (this.fragment) gl.deleteShader(this.fragment);
        if (this.program) gl.deleteProgram(this.program);
        this.vertex = this.fragment = this.program = null;
    }
}
