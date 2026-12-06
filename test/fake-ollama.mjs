// Faux Ollama pour tester l'interface et la boucle agent sans GPU.
// Usage : node test/fake-ollama.mjs [port]  puis OLLAMA_URL=http://127.0.0.1:<port>
// - un message contenant « cherche » déclenche un appel à web_search puis une réponse
// - un message contenant « retiens » déclenche remember
// - les embeddings sont un hachage déterministe des mots (même mots → vecteurs proches)
import http from "node:http";

const port = Number(process.argv[2] ?? 11555);
const DIM = 64;
const installed = new Set(["qwen3.5:9b", "qwen3.5:4b", "embeddinggemma:latest"]);
const loaded = new Map();

function vec(text) {
  const v = new Array(DIM).fill(0);
  for (const w of text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").split(/\W+/).filter((x) => x.length > 2)) {
    let h = 2166136261;
    for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    v[Math.abs(h) % DIM] += 1;
  }
  return v;
}

const read = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b ? JSON.parse(b) : {})); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const body = req.method === "GET" ? {} : await read(req);
  const json = (o, s = 200) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };

  if (url.pathname === "/api/version") return json({ version: "0.0.0-fake" });
  if (url.pathname === "/api/tags") return json({ models: [...installed].map((name) => ({ name, size: 6.6e9, details: { parameter_size: "9B", quantization_level: "Q4_K_M" } })) });
  if (url.pathname === "/api/ps") return json({ models: [...loaded.values()] });
  if (url.pathname === "/api/embed") return json({ embeddings: body.input.map(vec) });
  if (url.pathname === "/api/generate") { loaded.set(body.model, { name: body.model, size: 7e9, size_vram: 7e9 }); return json({ done: true }); }
  if (url.pathname === "/api/delete") { installed.delete(body.model); return json({}); }
  if (url.pathname === "/api/pull") {
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    for (let i = 0; i <= 10; i++) { res.write(JSON.stringify({ status: "pulling", total: 1000, completed: i * 100 }) + "\n"); await sleep(30); }
    installed.add(body.model);
    res.end(JSON.stringify({ status: "success" }) + "\n");
    return;
  }
  if (url.pathname === "/api/chat") {
    const msgs = body.messages;
    const last = msgs[msgs.length - 1];
    loaded.set(body.model, { name: body.model, size: 7e9, size_vram: 7e9 });
    if (!body.stream) {
      const sys = msgs[0]?.content ?? "";
      if (body.format) return json({ message: { role: "assistant", content: JSON.stringify({ facts: /je suis|j'utilise|je code/i.test(msgs[1]?.content ?? "") ? [{ fact: "L'utilisateur code en TypeScript.", scope: "global" }] : [] }) } });
      if (/titre/i.test(sys)) return json({ message: { role: "assistant", content: "Titre de test" } });
      return json({ message: { role: "assistant", content: "## Résumé\n- Conversation de test compactée." } });
    }
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    const send = (o) => res.write(JSON.stringify(o) + "\n");
    if (last.role === "user" && /cherche/i.test(last.content) && body.tools?.some((t) => t.function.name === "web_search")) {
      send({ message: { role: "assistant", content: "", tool_calls: [{ function: { name: "web_search", arguments: { query: "test atelier" } } }] }, done: false });
      send({ message: { role: "assistant", content: "" }, done: true, eval_count: 5, eval_duration: 1e8, prompt_eval_count: 100 });
      return res.end();
    }
    if (last.role === "user" && /retiens/i.test(last.content)) {
      send({ message: { role: "assistant", content: "", tool_calls: [{ function: { name: "remember", arguments: { fact: "L'utilisateur aime le café noir." } } }] }, done: false });
      send({ message: { role: "assistant", content: "" }, done: true, eval_count: 5, eval_duration: 1e8 });
      return res.end();
    }
    if (body.think) for (const w of ["Je ", "réfléchis ", "un peu."]) { send({ message: { role: "assistant", content: "", thinking: w }, done: false }); await sleep(10); }
    const reply = last.role === "tool" ? `D'après l'outil ${last.tool_name} : c'est fait.` : `Réponse à « ${last.content.slice(0, 40)} ».\n\n\`\`\`ts\nconst ok = true;\n\`\`\``;
    for (const w of reply.split(/(?<= )/)) { send({ message: { role: "assistant", content: w }, done: false }); await sleep(8); }
    send({ message: { role: "assistant", content: "" }, done: true, eval_count: 42, eval_duration: 5e8, prompt_eval_count: 321, load_duration: 2e6 });
    return res.end();
  }
  json({ error: "not found" }, 404);
}).listen(port, "127.0.0.1", () => console.log(`fake ollama on ${port}`));
