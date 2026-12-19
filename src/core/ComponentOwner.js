import { TransformComponent } from "./TransformComponent.js";

export function ReadOwnerPosition(owner) {
    const transform = owner?.GetComponent?.(TransformComponent);
    if (transform && transform.owner === owner) return { x: transform.x, y: transform.y };
    if (owner?.position) return { x: owner.position.x ?? 0, y: owner.position.y ?? 0 };
    return { x: owner?.x ?? 0, y: owner?.y ?? 0 };
}

export function WriteOwnerPosition(owner, x, y) {
    if (!owner) return;

    const transform = owner.GetComponent?.(TransformComponent);
    if (transform && transform.owner === owner && (transform.x !== x || transform.y !== y)) {
        transform.x = x;
        transform.y = y;
    }

    if (owner.position?.SetValue) {
        owner.position.SetValue(x, y);
        return;
    }

    if (owner.position) {
        owner.position.x = x;
        owner.position.y = y;
        return;
    }

    owner.x = x;
    owner.y = y;
}

export function MoveOwner(owner, dx, dy) {
    const pos = ReadOwnerPosition(owner);
    WriteOwnerPosition(owner, pos.x + dx, pos.y + dy);
}

export function ReadOwnerSize(owner) {
    if (owner?.size) return { x: owner.size.x ?? 0, y: owner.size.y ?? 0 };
    return { x: owner?.width ?? 0, y: owner?.height ?? 0 };
}

export function WriteOwnerSize(owner, width, height) {
    if (!owner) return;

    if (owner.size?.SetValue) {
        owner.size.SetValue(width, height);
        return;
    }

    if (owner.size) {
        owner.size.x = width;
        owner.size.y = height;
        return;
    }

    owner.width = width;
    owner.height = height;
}
