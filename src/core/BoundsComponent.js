import { Component } from "./Component.js";
import { ReadOwnerPosition, ReadOwnerSize, WriteOwnerSize } from "./ComponentOwner.js";

/**
 * Supplies a reusable AABB for collision tests and pointer selection.
 */
export class BoundsComponent extends Component {
    constructor({
        width = null,
        height = null,
        offsetX = 0,
        offsetY = 0,
        solid = true,
        syncOwnerSize = true,
    } = {}) {
        super();
        this.width = width ?? 0;
        this.height = height ?? 0;
        this.offsetX = offsetX;
        this.offsetY = offsetY;
        this.solid = solid;
        this.syncOwnerSize = syncOwnerSize;
        this.hasInitialSize = width !== null || height !== null;
    }

    OnAttach(owner) {
        super.OnAttach(owner);
        const size = ReadOwnerSize(owner);

        if (!this.hasInitialSize) {
            this.width = size.x;
            this.height = size.y;
            return;
        }

        if (this.syncOwnerSize) WriteOwnerSize(owner, this.width, this.height);
    }

    GetAABB() {
        const pos = ReadOwnerPosition(this.owner);
        return {
            x: pos.x + this.offsetX,
            y: pos.y + this.offsetY,
            width: this.width,
            height: this.height,
        };
    }

    ContainsPoint(x, y) {
        const box = this.GetAABB();
        return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
    }

    Intersects(other) {
        const a = this.GetAABB();
        const b = typeof other?.GetAABB === "function" ? other.GetAABB() : other;
        if (!b) return false;

        return a.x < b.x + b.width
            && a.x + a.width > b.x
            && a.y < b.y + b.height
            && a.y + a.height > b.y;
    }
}
