/** @returns {FieldSpec} */
export function num(min?: number, max?: number, editor?: string): FieldSpec;
/** @returns {FieldSpec} */
export function curve(min?: number, max?: number): FieldSpec;
/** @returns {FieldSpec} */
export function color(): FieldSpec;
/** @returns {FieldSpec} */
export function choice(...options: any[]): FieldSpec;
/** @returns {FieldSpec} */
export function text(editor?: string): FieldSpec;
/** @returns {FieldSpec} */
export function flag(): FieldSpec;
/** @returns {FieldSpec} */
export function integer(min?: number, max?: number): FieldSpec;
/** @returns {FieldSpec} */
export function object(fields: any, extra?: {}): FieldSpec;
/** Keys every layer definition may have, with their specs. */
export const COMMON_LAYER_FIELDS: Readonly<{
    type: FieldSpec;
    id: FieldSpec;
    name: FieldSpec;
    enabled: FieldSpec;
    minQuality: FieldSpec;
    seed: FieldSpec;
}>;
export type FieldSpec = {
    kind: string;
    editor?: string;
    min?: number;
    max?: number;
    options?: string[];
    fields?: Record<string, FieldSpec>;
    group?: string;
    accept?: string[];
    default?: any;
    unit?: string;
    description?: string;
};
