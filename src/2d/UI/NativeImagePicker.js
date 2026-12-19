/** Local file selection for a HUD action. No upload or persistent file access. */
export class NativeImagePicker {
    /** Invoke during a user gesture. Cancellation resolves to null.
     * @returns {Promise<{name:string,image:HTMLImageElement}|null>}
     */
    Open() {
        this.Cancel();
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        return new Promise((resolve, reject) => {
            const finish = (result, error = null) => {
                if (this.cancel !== cancel) return;
                this.cancel = null;
                input.onchange = input.oncancel = null;
                if (error) reject(error);
                else resolve(result);
            };
            const cancel = () => finish(null);
            this.cancel = cancel;
            input.oncancel = cancel;
            input.onchange = async () => {
                const file = input.files?.[0];
                if (!file) { cancel(); return; }
                let url;
                try {
                    const image = new Image();
                    url = URL.createObjectURL(file);
                    image.src = url;
                    await image.decode();
                    finish({name: file.name, image});
                } catch (error) { finish(null, error); }
                finally { if (url) URL.revokeObjectURL(url); }
            };
            try { input.click(); } catch (error) { finish(null, error); }
        });
    }

    Cancel() { this.cancel?.(); }
}
