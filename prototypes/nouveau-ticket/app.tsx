// PROTOTYPE jetable (#157) : A = toCompose, B = composer de bb posé dans la page.
import { definePluginApp, useBbNavigate, useSdk, experimental_NewThreadComposer as NewThreadComposer } from "@get-bb/plugin-sdk/app";
import { useEffect, useState } from "react";

const PROMPTS: Record<string, string> = {
  noter: "/new-ticket ",
  griller: "/mattpocock-skills:grill-with-docs Crée d'abord le ticket. ",
  carte: "/mattpocock-skills:wayfinder ",
};
const LABELS: Record<string, [string, string]> = {
  noter: ["Noter", "Un ticket à trier, sans question"],
  griller: ["Griller", "Le ticket, puis les questions"],
  carte: ["Tracer une carte", "Trop gros pour une session"],
};
const box = (on: boolean) => ({ border: "1px solid " + (on ? "#333" : "#ddd"), borderRadius: 10, padding: "8px 12px", background: "white", textAlign: "left" as const });
function Page() {
  const nav = useBbNavigate() as any;
  const sdk = useSdk() as any;
  const [projects, setProjects] = useState<any[]>([]);
  const [project, setProject] = useState<string>();
  const [kind, setKind] = useState("noter");
  useEffect(() => { sdk.projects.list().then((r: any) => setProjects(Array.isArray(r) ? r : r.projects ?? [])); }, []);
  return <div style={{ padding: 16, overflow: "auto", height: "100%", width: 440, marginLeft: "auto", display: "flex", flexDirection: "column", borderLeft: "1px solid #ddd" }}>
    {projects.map((p) => <div key={p.id}><small>A · {p.name}</small>
      {Object.keys(PROMPTS).map((k) => [false, true].map((r) =>
        <button key={k + r} style={{ margin: 4, fontSize: 11, border: "1px solid" }} data-t={`${p.name}-${k}-${r}`}
          onClick={() => nav.toCompose({ projectId: p.id, initialPrompt: PROMPTS[k], focusPrompt: true, ...(r ? { experimental_replacePrompt: true } : {}) })}>
          {k}{r ? " !" : ""}</button>))}
    </div>)}
    <hr style={{ margin: "12px 0" }} />
    <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
      {projects.map((p) => <button key={p.id} data-p={p.name} style={box(project === p.id)} onClick={() => setProject(p.id)}>{p.name}</button>)}
    </div>
    <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
      {Object.entries(LABELS).map(([k, [l, d]]) => <button key={k} data-k={k} style={box(kind === k)} onClick={() => setKind(k)}><b>{l}</b><br /><small>{d}</small></button>)}
    </div>
    {project && <div style={{ flex: 1, minHeight: 0 }}><NewThreadComposer defaultProjectId={project} defaultProviderId="claude-code" defaultModel="claude-haiku-5-5"
      placeholder="Ton idée" draftKey="nouveau-ticket"
      onSubmit={async (request: any) => {
        console.log("REQ " + JSON.stringify(request.input));
        const input = request.input.map((i: any, n: number) => n === 0 && i.type === "text" ? { ...i, text: PROMPTS[kind] + i.text } : i);
        const t: any = await sdk.threads.spawn({ ...request, input });
        nav.toThread(t.id);
      }} /></div>}
  </div>;
}
export default definePluginApp((app) => {
  app.slots.navPanel({ id: "proto", title: "Proto", icon: "ListTodo", path: "proto", component: Page });
});
