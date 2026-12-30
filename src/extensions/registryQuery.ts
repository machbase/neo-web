import { resolvePublicRequest } from '@/dashboardRuntime/boardEnv';
import { getTqlChart } from '@/api/repository/machiot';
import { checkShareAvailable } from '@/utils/shareAvailability';
import { SERVER_PATHS } from './serverFs';
import { REGISTRY_COMPLETION } from './registry';

// JSH mounts the default --file directory at /work. Its fs shim can label *any*
// readdir error ENOENT. Confirm absence from a readable parent before publishing an empty list.
export const REGISTRY_TQL = `FAKE(once(1))
SCRIPT("js", {
    ${SERVER_PATHS}
    function registryNames() {
        return statPath(registryDir) ? children(registryDir) : [];
    }
    const entries = [];
    const diagnostics = [];
    for (const name of registryNames()) {
        if (name.startsWith(".") || !name.endsWith(".json")) continue;
        const installName = name.slice(0, -5), path = registryDir + "/" + name;
        try {
            const stat = fs.lstatSync(path);
            if (!stat.isFile() || stat.isSymbolicLink()) continue;
            const record = JSON.parse(fs.readFileSync(path, "utf8"));
            if (record && record.published === false) continue;
            entries.push({ installName, record });
        } catch (error) {
            if (error.code === "ENOENT" && !registryNames().includes(name)) continue;
            diagnostics.push({ installName, message: String(error) });
        }
    }
    $.yield(JSON.stringify({ marker: "${REGISTRY_COMPLETION}", ok: true, entries, diagnostics }));
})
JSON(rowsFlatten(true))`;

export async function requestRegistry(access: 'public' | 'authenticated'): Promise<unknown> {
    if (access === 'public') {
        if (!(await checkShareAvailable())) throw new Error('Shared links are not available on this server.');
        const plan = resolvePublicRequest({ target: 'registry' });
        const response = await fetch(plan.endpoint, { method: plan.method, body: REGISTRY_TQL, credentials: plan.credentials });
        if (response.status !== 200) throw new Error(`Extension registry request failed (HTTP ${response.status}).`);
        return response.json();
    }
    const response = await getTqlChart(REGISTRY_TQL, 'dsh');
    if (response instanceof Error) throw response;
    if (response.status !== 200) throw new Error(`Extension registry request failed (HTTP ${response.status}).`);
    return response.data;
}
