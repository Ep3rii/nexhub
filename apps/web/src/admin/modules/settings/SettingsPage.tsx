import { type SettingsResponse, settingsResponseSchema } from "@mi/shared";
import { Tabs } from "radix-ui";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "../../../ui/index.ts";
import { describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { IpRangesTab } from "./IpRangesTab.tsx";
import { SecurityTab } from "./SecurityTab.tsx";
import { SiteTab } from "./SiteTab.tsx";

/** Configurações do sistema (T069b): só administradores. */
export default function SettingsPage() {
  const { api } = useSession();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<ReturnType<typeof describeError> | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.get("/settings", settingsResponseSchema));
      setError(null);
    } catch (err) {
      setError(describeError(err));
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const trigger =
    "rounded-t px-4 py-2 text-slate-800 hover:bg-slate-100 data-[state=active]:border-b-2 data-[state=active]:border-blue-700 data-[state=active]:font-semibold data-[state=active]:text-blue-900";

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold text-slate-900">Configurações</h1>
      {error ? (
        <Alert variant="error" reference={error.reference}>
          {error.message}
        </Alert>
      ) : null}
      {data ? (
        <Tabs.Root defaultValue="security" className="flex flex-col gap-4">
          <Tabs.List aria-label="Seções das configurações" className="flex gap-1 border-b border-slate-300">
            <Tabs.Trigger value="security" className={trigger}>
              Segurança
            </Tabs.Trigger>
            <Tabs.Trigger value="access" className={trigger}>
              Acesso ao painel
            </Tabs.Trigger>
            <Tabs.Trigger value="site" className={trigger}>
              Site
            </Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="security">
            <SecurityTab
              params={data.security}
              version={data.versions.security}
              onSaved={(security, version) =>
                setData({ ...data, security, versions: { ...data.versions, security: version } })
              }
              onConflict={load}
            />
          </Tabs.Content>
          <Tabs.Content value="access">
            <IpRangesTab
              ranges={data.ipRanges}
              version={data.versions.ipRanges}
              currentIp={data.currentIp}
              onSaved={(ipRanges, version) =>
                setData({ ...data, ipRanges, versions: { ...data.versions, ipRanges: version } })
              }
              onConflict={load}
            />
          </Tabs.Content>
          <Tabs.Content value="site">
            <SiteTab
              name={data.site.name}
              version={data.versions.site}
              onSaved={(name, version) =>
                setData({ ...data, site: { name }, versions: { ...data.versions, site: version } })
              }
              onConflict={load}
            />
          </Tabs.Content>
        </Tabs.Root>
      ) : !error ? (
        <p role="status" className="text-slate-700">
          Carregando…
        </p>
      ) : null}
    </section>
  );
}
