/**
 * Codec negotiation: a small registry of wire codecs, and the handshake both sides use to agree on
 * them, so a server and its clients can move off plain JSON one message family at a time without
 * breaking anyone still on JSON.
 *
 * The handshake, on top of any socket that already exchanges JSON messages:
 *
 * 1. The server's hello advertises what it can speak: `{ t: "hello", ..., codecs: ["delta1"] }`
 *    (`AdvertiseCodecs`). A server that sends no `codecs` speaks JSON only.
 * 2. A client that knows some of them asks for those, in the server's order of preference:
 *    `{ t: "codec", want: ["delta1"] }` (`ChooseCodecs`, `CodecRequest`). A client that knows none
 *    (or an older client) sends nothing and stays on JSON.
 * 3. The server keeps the ones it really has (`AcceptCodecs`) for that connection and answers
 *    `{ t: "codec", use: ["delta1"] }` (`CodecReply`). Names it does not know are ignored.
 *
 * Both sides then wrap their send and receive (`CreateCodecChannel`): app code keeps sending and
 * receiving plain message objects. JSON is always there: it is the fallback for every connection
 * and every message, and the handshake itself is always JSON text.
 *
 * Nothing here owns a socket. The functions work with any transport (a browser `WebSocket`, `ws`
 * in Node, the engine's `NetworkClient`), so a game can adopt them without changing its client.
 *
 * A codec is `{ encode(message) -> string | ArrayBuffer, decode(data) -> message | null }`.
 * `decode` receives every frame once the codec is active or requested, including JSON text sent
 * before the switch (`JsonCodec.decode` reads that), and may return `null` to swallow a frame. A
 * codec may keep state (one instance per connection), e.g. to merge diffs into earlier messages.
 */

/** The name of the always-available fallback. */
export const JSON_CODEC = "json";

const textDecoder = typeof TextDecoder === "function" ? new TextDecoder() : null;

/** Text of a frame: strings as they are, binary frames (ArrayBuffer, typed arrays) as UTF-8. */
export function FrameText(data) {
    if (typeof data === "string") return data;
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        if (!textDecoder) throw new Error("This runtime has no TextDecoder.");
        return textDecoder.decode(data);
    }
    return String(data);
}

/** Whether a frame is binary (ArrayBuffer or a typed array view). */
export function IsBinaryFrame(data) {
    return data instanceof ArrayBuffer || ArrayBuffer.isView(data);
}

/** Plain JSON: what every connection speaks before (and without) negotiation. */
export const JsonCodec = Object.freeze({
    encode: message => JSON.stringify(message),
    decode: data => JSON.parse(FrameText(data)),
});

/**
 * Developer switches, read when a channel is created: `forceJson` makes every new channel ignore
 * offers and requests (the connection stays on JSON both ways), and `log(name, message)` is called
 * with each message a non-JSON codec decoded (to read binary traffic while debugging). A game may
 * set them from a URL flag or a settings panel; channels created with explicit options win.
 */
export const CodecDebug = { forceJson: false, log: null };

const CodecName = /^[a-z][a-z0-9._-]{0,31}$/;

/** name -> codec. JSON is built in and cannot be replaced. */
export class CodecRegistry {
    /** @param {Object<string, {encode: Function, decode: Function}>} [codecs] - Initial codecs by name. */
    constructor(codecs = {}) {
        this.codecs = new Map();
        for (const [name, codec] of Object.entries(codecs)) this.Register(name, codec);
    }

    /**
     * Adds a codec. Names are lowercase identifiers (`delta1`, `bin.v2`), at most 32 characters.
     * @param {string} name - Codec name.
     * @param {{encode: Function, decode: Function}} codec - The codec.
     * @returns {CodecRegistry} This registry.
     */
    Register(name, codec) {
        if (name === JSON_CODEC) throw new Error("JSON is built in and cannot be replaced.");
        if (typeof name !== "string" || !CodecName.test(name)) throw new Error(`Invalid codec name: ${name}`);
        if (!codec || typeof codec.encode !== "function" || typeof codec.decode !== "function") throw new Error(`Codec ${name} needs encode and decode functions.`);
        this.codecs.set(name, codec);
        return this;
    }

    /**
     * @param {string} name - Codec name.
     * @returns {boolean} Whether the codec is known (JSON always is).
     */
    Has(name) {
        return name === JSON_CODEC || this.codecs.has(name);
    }

    /**
     * @param {string} name - Codec name.
     * @returns {{encode: Function, decode: Function}|null} The codec (JsonCodec for `json`), or null.
     */
    Get(name) {
        if (name === JSON_CODEC) return JsonCodec;
        return this.codecs.get(name) ?? null;
    }

    /** @returns {string[]} Registered codec names, in registration order (JSON not included). */
    Names() {
        return [...this.codecs.keys()];
    }
}

/** Names from an untrusted list: strings that look like codec names, once each, at most 16. */
function CleanNames(list) {
    if (!Array.isArray(list)) return [];
    const names = [];
    for (const name of list) {
        if (typeof name !== "string" || !CodecName.test(name) || name === JSON_CODEC || names.includes(name)) continue;
        names.push(name);
        if (names.length >= 16) break;
    }
    return names;
}

/**
 * Server: the hello with `codecs` added (the registry's names), or unchanged when there are none
 * or `forceJson` is on.
 * @param {Object} hello - The server's hello message.
 * @param {CodecRegistry} registry - The server's codecs.
 * @param {{forceJson?: boolean}} [options]
 * @returns {Object} The hello to send.
 */
export function AdvertiseCodecs(hello, registry, { forceJson = CodecDebug.forceJson } = {}) {
    const names = forceJson ? [] : registry.Names();
    return names.length ? { ...hello, codecs: names } : hello;
}

/**
 * Client: which of the server's offered codecs to ask for (the ones this registry knows, in the
 * server's order). Empty when the server offered none (an older server), when nothing matches, or
 * with `forceJson`.
 * @param {*} offered - The hello's `codecs` (anything: an older server sends none).
 * @param {CodecRegistry} registry - The client's codecs.
 * @param {{forceJson?: boolean}} [options]
 * @returns {string[]} Names to request.
 */
export function ChooseCodecs(offered, registry, { forceJson = CodecDebug.forceJson } = {}) {
    if (forceJson) return [];
    return CleanNames(offered).filter(name => registry.Has(name));
}

/**
 * Server: which of the client's requested codecs this server will use (it knows them), in the
 * client's order. Unknown names are ignored; empty means JSON.
 * @param {*} want - The request's `want` (untrusted).
 * @param {CodecRegistry} registry - The server's codecs.
 * @param {{forceJson?: boolean}} [options]
 * @returns {string[]} Accepted names.
 */
export function AcceptCodecs(want, registry, { forceJson = CodecDebug.forceJson } = {}) {
    if (forceJson) return [];
    return CleanNames(want).filter(name => registry.Has(name));
}

/** @param {string[]} want @returns {{t: string, want: string[]}} The client's request. */
export const CodecRequest = want => ({ t: "codec", want: [...want] });

/** @param {string[]} use @returns {{t: string, use: string[]}} The server's answer. */
export const CodecReply = use => ({ t: "codec", use: [...use] });

/**
 * Wraps one connection's send and receive in the negotiated codecs. App code calls `Send(message)`
 * and feeds every received frame to `Receive(data)`, which returns the decoded message (or null
 * when the frame was swallowed: a codec chose to, or the server consumed a client's request).
 *
 * The client answers a hello that offers codecs by sending `{ t: "codec", want }` (JSON) and
 * decodes with the first wanted codec from then on, so the server may switch as soon as it reads
 * the request; the server's `{ t: "codec", use }` settles the list. The server, on `{ t: "codec",
 * want }`, accepts what it knows, answers, and from then on encodes with the first accepted codec.
 * Every frame of the handshake is JSON text. `channel.codecs` is the accepted list and
 * `channel.Has(name)` checks one: a game can use a codec name as a feature flag (diffs instead of
 * full records) while still sending JSON.
 *
 * @param {Object} options
 * @param {CodecRegistry} options.registry - This side's codecs (one registry per connection when codecs keep state).
 * @param {"client"|"server"} [options.role="client"]
 * @param {(data: string|ArrayBuffer) => void} options.send - Writes one frame to the socket.
 * @param {boolean} [options.forceJson] - Stay on JSON whatever is offered (defaults to `CodecDebug.forceJson`).
 * @param {(name: string, message: Object) => void|null} [options.log] - Sees each message a non-JSON codec decoded (defaults to `CodecDebug.log`).
 * @returns {CodecChannel}
 */
export function CreateCodecChannel({ registry, role = "client", send, forceJson = CodecDebug.forceJson, log = CodecDebug.log }) {
    if (!(registry instanceof CodecRegistry)) throw new Error("CreateCodecChannel needs a CodecRegistry.");
    if (typeof send !== "function") throw new Error("CreateCodecChannel needs a send function.");
    return new CodecChannel({ registry, role, send, forceJson: Boolean(forceJson), log: typeof log === "function" ? log : null });
}

export class CodecChannel {
    constructor({ registry, role, send, forceJson, log }) {
        this.registry = registry;
        this.role = role;
        this.write = send;
        this.forceJson = forceJson;
        this.log = log;
        /** Accepted codecs (the server's `use`), in order of preference. Empty: JSON. */
        this.codecs = [];
        /** Client: what it asked for and has not heard back about. */
        this.requested = [];
    }

    /** The codec frames are sent with: the first accepted one, else JSON. */
    get active() {
        return this.codecs[0] ?? JSON_CODEC;
    }

    /** The codec frames are read with: the active one, or (client) the first one asked for. */
    get reading() {
        return this.codecs[0] ?? this.requested[0] ?? JSON_CODEC;
    }

    /**
     * @param {string} name - Codec name.
     * @returns {boolean} Whether the connection accepted that codec.
     */
    Has(name) {
        return name === JSON_CODEC || this.codecs.includes(name);
    }

    /** Encodes a message with the active codec (no send). */
    Encode(message) {
        return this.registry.Get(this.active).encode(message);
    }

    /** Encodes and sends a plain message object. */
    Send(message) {
        this.write(this.Encode(message));
    }

    /** Sends a handshake message, always as JSON text. */
    SendJson(message) {
        this.write(JsonCodec.encode(message));
    }

    /**
     * Decodes one received frame and runs the handshake.
     * @param {string|ArrayBuffer|ArrayBufferView} data - The frame.
     * @returns {Object|null} The message for the app, or null when there is none.
     */
    Receive(data) {
        const name = this.reading;
        const message = this.registry.Get(name).decode(data);
        if (message && name !== JSON_CODEC && this.log && IsBinaryFrame(data)) this.log(name, message);
        if (!message || typeof message !== "object") return message ?? null;
        if (this.role === "client") this.ClientHandshake(message);
        else if (message.t === "codec" && Array.isArray(message.want)) {
            this.Accept(message.want);
            return null;
        }
        return message;
    }

    ClientHandshake(message) {
        if (message.t === "hello" && Array.isArray(message.codecs)) {
            // A new hello (a reconnect on the same channel) starts the negotiation over.
            this.codecs = [];
            this.requested = ChooseCodecs(message.codecs, this.registry, { forceJson: this.forceJson });
            if (this.requested.length) this.SendJson(CodecRequest(this.requested));
        }
        else if (message.t === "codec" && Array.isArray(message.use)) {
            // Only what this client asked for (and knows): anything else the server says is ignored.
            this.codecs = CleanNames(message.use).filter(name => this.requested.includes(name) && this.registry.Has(name));
            this.requested = [];
        }
    }

    /** Server: answers a client's `want` (JSON) and switches to what was accepted. */
    Accept(want) {
        const use = AcceptCodecs(want, this.registry, { forceJson: this.forceJson });
        this.SendJson(CodecReply(use));
        this.codecs = use;
        return use;
    }

    /** Server: the hello with this channel's codecs advertised. */
    Hello(hello) {
        return AdvertiseCodecs(hello, this.registry, { forceJson: this.forceJson });
    }
}
