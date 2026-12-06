import { Input } from '../../core/Input/Input.js';
import { LogicalSize } from '../../core/Window/PixelRatio.js';

/** Platform text-entry bridge. TextBox owns all visible rendering and its lifetime. */
export class NativeTextInput {
    constructor(owner) {
        this.owner = owner;
        const options = owner.nativeOptions ?? {};
        this.element = document.createElement('input');
        this.element.dataset.gameforgeInput = 'true';
        this.element.type = options.type === 'password' ? 'password' : 'text';
        this.element.autocomplete = options.autocomplete ?? 'off';
        if (options.inputMode) this.element.inputMode = options.inputMode;
        if (options.autocapitalize) this.element.setAttribute('autocapitalize', options.autocapitalize);
        if (options.spellcheck !== undefined) this.element.spellcheck = Boolean(options.spellcheck);
        // Phones autocorrect usernames, addresses and passwords into something else.
        if (options.spellcheck === false || options.type === 'password') this.element.setAttribute('autocorrect', 'off');
        this.element.setAttribute('aria-label', owner.placeholder || 'Game text input');
        this.element.enterKeyHint = options.enterKeyHint ?? 'send';
        this.element.maxLength = owner.maxLength;
        this.element.value = owner.text;
        Object.assign(this.element.style, { position: 'fixed', width: '1px', height: '1px',
            opacity: '0', padding: '0', border: '0', fontSize: '16px', pointerEvents: 'none' });
        this.onInput = () => { owner.text = this.element.value.slice(0, owner.maxLength); owner.ResetCaretBlink(); };
        this.onKey = event => {
            event.stopPropagation();
            if (event.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); owner.onSubmit?.(owner.text); }
            if (event.key === 'Escape') { event.preventDefault(); owner.SetActive(false); }
            if (event.key === 'Tab' && owner.onTab) { event.preventDefault(); owner.onTab(event.shiftKey ? -1 : 1); }
        };
        this.onKeyUp = event => event.stopPropagation();
        this.onBlur = () => owner.SetActive(false);
        this.element.addEventListener('input', this.onInput);
        this.element.addEventListener('keydown', this.onKey);
        this.element.addEventListener('keyup', this.onKeyUp);
        this.element.addEventListener('blur', this.onBlur);
        document.body.append(this.element);
    }
    Focus() {
        Input.ClearKeyboard();
        this.Position();
        this.element.focus({ preventScroll: true });
    }
    /** Canvas pixels at the bottom of `screen` hidden by an on-screen keyboard (visualViewport). */
    static KeyboardInset(screen) {
        const view = typeof window !== 'undefined' ? window.visualViewport : null;
        const canvas = screen?.Canvas;
        if (!view || !canvas?.getBoundingClientRect) return 0;
        const bounds = canvas.getBoundingClientRect();
        if (!(bounds.height > 0)) return 0;
        const covered = bounds.bottom - (view.offsetTop + view.height);
        const height = LogicalSize(canvas).height;
        return covered > 1 ? Math.min(height, covered * height / bounds.height) : 0;
    }
    Position() {
        const canvas = this.owner.screen.Canvas;
        const bounds = canvas.getBoundingClientRect();
        const size = LogicalSize(canvas);
        this.element.style.left = `${bounds.left + this.owner.rect.x * bounds.width / size.width}px`;
        this.element.style.top = `${bounds.top + this.owner.rect.y * bounds.height / size.height}px`;
    }
    Dispose() {
        this.element.removeEventListener('input', this.onInput);
        this.element.removeEventListener('keydown', this.onKey);
        this.element.removeEventListener('keyup', this.onKeyUp);
        this.element.removeEventListener('blur', this.onBlur);
        this.element.remove();
    }
}
