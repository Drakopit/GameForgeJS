/** Text of a frame: strings as they are, binary frames (ArrayBuffer, typed arrays) as UTF-8. */
export function FrameText(data: any): string;
/** Whether a frame is binary (ArrayBuffer or a typed array view). */
export function IsBinaryFrame(data: any): data is ArrayBuffer | ArrayBufferView<ArrayBufferLike>;
/**
 * Server: the hello with `codecs` added (the registry's names), or unchanged when there are none
 * or `forceJson` is on.
 * @param {Object} hello - The server's hello message.
 * @param {CodecRegistry} registry - The server's codecs.
 * @param {{forceJson?: boolean}} [options]
 * @returns {Object} The hello to send.
 */
export function AdvertiseCodecs(hello: any, registry: CodecRegistry, { forceJson }?: {
    forceJson?: boolean;
}): any;
/**
 * Client: which of the server's offered codecs to ask for (the ones this registry knows, in the
 * server's order). Empty when the server offered none (an older server), when nothing matches, or
 * with `forceJson`.
 * @param {*} offered - The hello's `codecs` (anything: an older server sends none).
 * @param {CodecRegistry} registry - The client's codecs.
 * @param {{forceJson?: boolean}} [options]
 * @returns {string[]} Names to request.
 */
export function ChooseCodecs(offered: any, registry: CodecRegistry, { forceJson }?: {
    forceJson?: boolean;
}): string[];
/**
 * Server: which of the client's requested codecs this server will use (it knows them), in the
 * client's order. Unknown names are ignored; empty means JSON.
 * @param {*} want - The request's `want` (untrusted).
 * @param {CodecRegistry} registry - The server's codecs.
 * @param {{forceJson?: boolean}} [options]
 * @returns {string[]} Accepted names.
 */
export function AcceptCodecs(want: any, registry: CodecRegistry, { forceJson }?: {
    forceJson?: boolean;
}): string[];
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
export function CreateCodecChannel({ registry, role, send, forceJson, log }: {
    registry: CodecRegistry;
    role?: "client" | "server";
    send: (data: string | ArrayBuffer) => void;
    forceJson?: boolean;
    log?: (name: string, message: any) => void | null;
}): CodecChannel;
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
export const JSON_CODEC: "json";
/** Plain JSON: what every connection speaks before (and without) negotiation. */
export const JsonCodec: Readonly<{
    encode: (message: any) => string;
    decode: (data: any) => any;
}>;
export namespace CodecDebug {
    let forceJson: boolean;
    let log: any;
}
/** name -> codec. JSON is built in and cannot be replaced. */
export class CodecRegistry {
    /** @param {Object<string, {encode: Function, decode: Function}>} [codecs] - Initial codecs by name. */
    constructor(codecs?: {
        [x: string]: {
            encode: Function;
            decode: Function;
        };
    });
    codecs: Map<any, any>;
    /**
     * Adds a codec. Names are lowercase identifiers (`delta1`, `bin.v2`), at most 32 characters.
     * @param {string} name - Codec name.
     * @param {{encode: Function, decode: Function}} codec - The codec.
     * @returns {CodecRegistry} This registry.
     */
    Register(name: string, codec: {
        encode: Function;
        decode: Function;
    }): CodecRegistry;
    /**
     * @param {string} name - Codec name.
     * @returns {boolean} Whether the codec is known (JSON always is).
     */
    Has(name: string): boolean;
    /**
     * @param {string} name - Codec name.
     * @returns {{encode: Function, decode: Function}|null} The codec (JsonCodec for `json`), or null.
     */
    Get(name: string): {
        encode: Function;
        decode: Function;
    } | null;
    /** @returns {string[]} Registered codec names, in registration order (JSON not included). */
    Names(): string[];
}
/** @param {string[]} want @returns {{t: string, want: string[]}} The client's request. */
export function CodecRequest(want: string[]): {
    t: string;
    want: string[];
};
/** @param {string[]} use @returns {{t: string, use: string[]}} The server's answer. */
export function CodecReply(use: string[]): {
    t: string;
    use: string[];
};
export class CodecChannel {
    constructor({ registry, role, send, forceJson, log }: {
        registry: any;
        role: any;
        send: any;
        forceJson: any;
        log: any;
    });
    registry: any;
    role: any;
    write: any;
    forceJson: any;
    log: any;
    /** Accepted codecs (the server's `use`), in order of preference. Empty: JSON. */
    codecs: any[];
    /** Client: what it asked for and has not heard back about. */
    requested: any[];
    /** The codec frames are sent with: the first accepted one, else JSON. */
    get active(): any;
    /** The codec frames are read with: the active one, or (client) the first one asked for. */
    get reading(): any;
    /**
     * @param {string} name - Codec name.
     * @returns {boolean} Whether the connection accepted that codec.
     */
    Has(name: string): boolean;
    /** Encodes a message with the active codec (no send). */
    Encode(message: any): any;
    /** Encodes and sends a plain message object. */
    Send(message: any): void;
    /** Sends a handshake message, always as JSON text. */
    SendJson(message: any): void;
    /**
     * Decodes one received frame and runs the handshake.
     * @param {string|ArrayBuffer|ArrayBufferView} data - The frame.
     * @returns {Object|null} The message for the app, or null when there is none.
     */
    Receive(data: string | ArrayBuffer | ArrayBufferView): any | null;
    ClientHandshake(message: any): void;
    /** Server: answers a client's `want` (JSON) and switches to what was accepted. */
    Accept(want: any): string[];
    /** Server: the hello with this channel's codecs advertised. */
    Hello(hello: any): any;
}
