// Codec negotiation (src/network/Codecs.js): the registry, the hello/codec handshake for new and
// old peers on both sides, round trips through wrapped send/receive, unknown codecs ignored, and
// the developer switches (force JSON, log decoded binary).
import test from "node:test";
import assert from "node:assert/strict";
import {
    AcceptCodecs, AdvertiseCodecs, ChooseCodecs, CodecDebug, CodecRegistry, CodecReply, CodecRequest, CreateCodecChannel, JSON_CODEC, JsonCodec,
} from "../src/network/index.js";

/** A toy binary codec: one byte of type length, the type, then the JSON of the rest. */
const encoder = new TextEncoder(), decoder = new TextDecoder();
const Packed = () => ({
    encode(message) {
        const type = encoder.encode(message.t), rest = encoder.encode(JSON.stringify({ ...message, t: undefined }));
        const bytes = new Uint8Array(1 + type.length + rest.length);
        bytes[0] = type.length;
        bytes.set(type, 1);
        bytes.set(rest, 1 + type.length);
        return bytes.buffer;
    },
    decode(data) {
        if (typeof data === "string") return JsonCodec.decode(data);
        const bytes = new Uint8Array(data);
        return { t: decoder.decode(bytes.subarray(1, 1 + bytes[0])), ...JSON.parse(decoder.decode(bytes.subarray(1 + bytes[0]))) };
    },
});

/** A stateful text codec, like a diff codec: `d` messages are merged into the last full `p`. */
const Diffs = () => {
    const known = new Map();
    return {
        encode: message => JSON.stringify(message),
        decode(data) {
            const message = JsonCodec.decode(data);
            if (message.t === "p") known.set(message.id, { ...message });
            if (message.t !== "d") return message;
            const base = known.get(message.id);
            if (!base) return null;
            Object.assign(base, message, { t: "p" });
            return { ...base };
        },
    };
};

/**
 * A client and a server channel joined by in-memory frames (delivered at once, in order). Each
 * side's app sees what `Receive` returns. `server: null` plays an older server that never heard
 * of codecs (it sends a hello without them and answers anything else with an error); `client:
 * null` plays an older client that just JSON.parses.
 */
function Link({ server = new CodecRegistry(), client = new CodecRegistry(), serverOptions = {}, clientOptions = {} } = {}) {
    const wire = { toClient: [], toServer: [] };
    const seen = { client: [], server: [] };
    let serverChannel = null, clientChannel = null;
    const deliverToServer = data => {
        wire.toServer.push(data);
        if (!serverChannel) {
            const message = JSON.parse(data);
            seen.server.push(message);
            if (message.t === "codec") deliverToClient(JSON.stringify({ t: "error", error: "Unknown message: codec" }));
            return;
        }
        const message = serverChannel.Receive(data);
        if (message) seen.server.push(message);
    };
    const deliverToClient = data => {
        wire.toClient.push(data);
        if (!clientChannel) { seen.client.push(JSON.parse(data)); return; }
        const message = clientChannel.Receive(data);
        if (message) seen.client.push(message);
    };
    if (server) serverChannel = CreateCodecChannel({ registry: server, role: "server", send: deliverToClient, ...serverOptions });
    if (client) clientChannel = CreateCodecChannel({ registry: client, role: "client", send: deliverToServer, ...clientOptions });
    const hello = { t: "hello", version: 1 };
    // The server's hello goes out as JSON, before anything else.
    deliverToClient(JSON.stringify(serverChannel ? serverChannel.Hello(hello) : hello));
    return {
        wire, seen, serverChannel, clientChannel,
        ToServer: message => clientChannel ? clientChannel.Send(message) : deliverToServer(JSON.stringify(message)),
        ToClient: message => serverChannel ? serverChannel.Send(message) : deliverToClient(JSON.stringify(message)),
    };
}

test("registry: JSON is built in, names are checked, codecs need encode and decode", () => {
    const registry = new CodecRegistry({ packed: Packed() });
    assert.equal(registry.Has(JSON_CODEC), true);
    assert.equal(registry.Get("json"), JsonCodec);
    assert.equal(registry.Has("packed"), true);
    assert.equal(registry.Get("nope"), null);
    assert.deepEqual(registry.Names(), ["packed"], "JSON is never advertised: it is implied");
    assert.throws(() => registry.Register("json", Packed()), /built in/);
    assert.throws(() => registry.Register("Bad Name", Packed()), /Invalid codec name/);
    assert.throws(() => registry.Register("half", { encode() {} }), /encode and decode/);
});

test("handshake helpers: advertise, choose in the server's order, accept only known names", () => {
    const server = new CodecRegistry({ delta1: Diffs(), packed: Packed() });
    const client = new CodecRegistry({ packed: Packed(), delta1: Diffs() });
    const hello = AdvertiseCodecs({ t: "hello", version: 1 }, server);
    assert.deepEqual(hello, { t: "hello", version: 1, codecs: ["delta1", "packed"] });
    assert.deepEqual(AdvertiseCodecs({ t: "hello" }, new CodecRegistry()), { t: "hello" }, "no codecs: the hello is unchanged");
    assert.deepEqual(ChooseCodecs(hello.codecs, client), ["delta1", "packed"]);
    assert.deepEqual(ChooseCodecs(undefined, client), [], "an older server offers nothing");
    assert.deepEqual(ChooseCodecs(["zstd9", 7, "packed", "packed", "json"], client), ["packed"], "unknown, malformed, repeated and json ignored");
    assert.deepEqual(AcceptCodecs(["zstd9", "delta1"], server), ["delta1"], "the server ignores names it does not know");
    assert.deepEqual(AcceptCodecs("delta1", server), [], "not a list: JSON");
    assert.deepEqual(CodecRequest(["delta1"]), { t: "codec", want: ["delta1"] });
    assert.deepEqual(CodecReply(["delta1"]), { t: "codec", use: ["delta1"] });
});

test("new client, new server: they agree, and messages round-trip through the binary codec both ways", () => {
    const link = Link({ server: new CodecRegistry({ packed: Packed() }), client: new CodecRegistry({ packed: Packed() }) });
    assert.deepEqual(JSON.parse(link.wire.toServer[0]), { t: "codec", want: ["packed"] }, "the request is JSON");
    assert.deepEqual(JSON.parse(link.wire.toClient[1]), { t: "codec", use: ["packed"] }, "the answer is JSON");
    assert.deepEqual(link.serverChannel.codecs, ["packed"]);
    assert.deepEqual(link.clientChannel.codecs, ["packed"]);
    assert.equal(link.clientChannel.Has("packed"), true);
    assert.equal(link.seen.server.length, 0, "the server channel consumes the request: the app never sees it");
    const move = { t: "move", col: 3, row: 4, path: [{ col: 2, row: 4 }] };
    link.ToServer(move);
    link.ToClient({ t: "moved", col: 3, row: 4, re: 1 });
    assert.ok(link.wire.toServer.at(-1) instanceof ArrayBuffer, "binary on the wire");
    assert.ok(link.wire.toClient.at(-1) instanceof ArrayBuffer);
    assert.deepEqual(link.seen.server.at(-1), move, "app code gets plain objects");
    assert.deepEqual(link.seen.client.at(-1), { t: "moved", col: 3, row: 4, re: 1 });
});

test("old client, new server: no request, so the connection stays on JSON both ways", () => {
    const link = Link({ server: new CodecRegistry({ packed: Packed() }), client: null });
    assert.deepEqual(link.seen.client[0].codecs, ["packed"], "the old client just sees an extra field in hello");
    link.ToClient({ t: "presence", id: 1 });
    link.ToServer({ t: "ping", id: 2 });
    assert.equal(typeof link.wire.toClient.at(-1), "string");
    assert.deepEqual(link.seen.client.at(-1), { t: "presence", id: 1 });
    assert.deepEqual(link.seen.server.at(-1), { t: "ping", id: 2 });
    assert.equal(link.serverChannel.active, JSON_CODEC);
});

test("new client, old server: a hello without codecs means no request and plain JSON", () => {
    const link = Link({ server: null, client: new CodecRegistry({ packed: Packed() }) });
    assert.equal(link.wire.toServer.length, 0, "nothing is asked of an older server");
    link.ToServer({ t: "login", id: 1 });
    link.ToClient({ t: "ok", re: 1 });
    assert.equal(typeof link.wire.toServer.at(-1), "string");
    assert.deepEqual(link.seen.server.at(-1), { t: "login", id: 1 });
    assert.deepEqual(link.seen.client.at(-1), { t: "ok", re: 1 });
    assert.deepEqual(link.clientChannel.codecs, []);
});

test("unknown codecs are ignored on both sides; a server that answers with one the client never asked for is ignored too", () => {
    const link = Link({ server: new CodecRegistry({ zstd9: Packed(), delta1: Diffs() }), client: new CodecRegistry({ delta1: Diffs() }) });
    assert.deepEqual(JSON.parse(link.wire.toServer[0]).want, ["delta1"], "the client asks only for what it knows");
    assert.deepEqual(link.clientChannel.codecs, ["delta1"]);
    // A client asking for something the server does not have gets JSON.
    const plain = Link({ server: new CodecRegistry({ delta1: Diffs() }), client: new CodecRegistry({ delta1: Diffs() }) });
    plain.serverChannel.Receive(JSON.stringify({ t: "codec", want: ["zstd9"] }));
    assert.deepEqual(plain.serverChannel.codecs, []);
    const client = CreateCodecChannel({ registry: new CodecRegistry({ delta1: Diffs() }), send: () => {} });
    client.Receive(JSON.stringify({ t: "hello", codecs: ["delta1"] }));
    client.Receive(JSON.stringify({ t: "codec", use: ["zstd9", "delta1"] }));
    assert.deepEqual(client.codecs, ["delta1"]);
});

test("a stateful text codec: diffs merge into the last full message; a diff without a base is swallowed", () => {
    const link = Link({ server: new CodecRegistry({ delta1: Diffs() }), client: new CodecRegistry({ delta1: Diffs() }) });
    assert.equal(link.serverChannel.Has("delta1"), true, "the server may now send diffs to this connection");
    link.ToClient({ t: "p", id: 7, name: "Ailsa", col: 1, row: 1 });
    link.ToClient({ t: "d", id: 7, col: 2 });
    link.ToClient({ t: "d", id: 99, col: 5 });
    assert.deepEqual(link.seen.client.slice(-2), [{ t: "p", id: 7, name: "Ailsa", col: 1, row: 1 }, { t: "p", id: 7, name: "Ailsa", col: 2, row: 1 }]);
    assert.equal(link.seen.client.some(message => message.id === 99), false);
});

test("developer switches: force JSON on either side, and log what a codec decoded from binary", t => {
    const forcedClient = Link({ server: new CodecRegistry({ packed: Packed() }), client: new CodecRegistry({ packed: Packed() }), clientOptions: { forceJson: true } });
    assert.equal(forcedClient.wire.toServer.length, 0, "a forced client asks for nothing");
    const forcedServer = Link({ server: new CodecRegistry({ packed: Packed() }), client: new CodecRegistry({ packed: Packed() }), serverOptions: { forceJson: true } });
    assert.equal(forcedServer.seen.client[0].codecs, undefined, "a forced server advertises nothing");
    // The global switch, read when a channel is created.
    CodecDebug.forceJson = true;
    t.after(() => { CodecDebug.forceJson = false; CodecDebug.log = null; });
    const global = Link({ server: new CodecRegistry({ packed: Packed() }), client: new CodecRegistry({ packed: Packed() }) });
    assert.equal(global.wire.toServer.length, 0);
    CodecDebug.forceJson = false;
    const logged = [];
    CodecDebug.log = (name, message) => logged.push([name, message.t]);
    const link = Link({ server: new CodecRegistry({ packed: Packed() }), client: new CodecRegistry({ packed: Packed() }) });
    link.ToClient({ t: "presence", id: 1 });
    link.ToServer({ t: "move", col: 1 });
    assert.deepEqual(logged, [["packed", "presence"], ["packed", "move"]], "binary frames are logged decoded; JSON handshake frames are not");
});

test("channels check their inputs", () => {
    assert.throws(() => CreateCodecChannel({ registry: {}, send: () => {} }), /CodecRegistry/);
    assert.throws(() => CreateCodecChannel({ registry: new CodecRegistry() }), /send/);
    const channel = CreateCodecChannel({ registry: new CodecRegistry(), send: () => {} });
    assert.equal(channel.Receive(new TextEncoder().encode('{"t":"x"}')).t, "x", "binary JSON text is read too");
});
