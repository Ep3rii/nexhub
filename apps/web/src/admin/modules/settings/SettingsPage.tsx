import { type SettingsResponse, settingsResponseSchema } from "@nexhub/shared";
import { Tabs } from "radix-ui";
import { useCallback, useState } from "react";
import { Alert } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { PageHeader, ProblemAlert, useLoad } from "../common.tsx";
import { IpRangesTab } from "./IpRangesTab.tsx";
import { SecurityTab } from "./SecurityTab.tsx";
import { SiteTab } from "./SiteTab.tsx";

type Section = "security" | "access" | "site";

/** Aviso que sobrevive à remontagem da aba depois de um conflito de versão. */
function ConflictNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Alert variant="warning" className="mb-4">
      Outra pessoa alterou estas configurações enquanto você editava. O formulário abaixo foi recarregado com
      os valores atuais: refaça suas alterações e salve de novo.
    </Alert>
  );
}

/**
 * Configurações do sistema (T069b): só administradores. Cada aba remonta quando a versão dela
 * muda (`key`), para não guardar valores antigos depois de um conflito de edição.
 */
export default function SettingsPage() {
  const { api } = useSession();
  const settings = useLoad(useCallback(() => api.get("/settings", settingsResponseSchema), [api]));
  const { data, problem: error, reload } = settings;
  const [conflict, setConflict] = useState<Section | null>(null);
  const setData = (section: Section, next: SettingsResponse) => {
    setConflict((c) => (c === section ? null : c));
    settings.setData(next);
  };
  const onConflict = (section: Section) => () => {
    setConflict(section);
    reload();
  };

  const trigger =
    "rounded-t px-4 py-2 text-ink-800 hover:bg-ink-100 data-[state=active]:border-b-2 data-[state=active]:border-brand-700 data-[state=active]:font-semibold data-[state=active]:text-brand-900";

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Configurações" />
      <ProblemAlert problem={error} />
      {data ? (
        <Tabs.Root defaultValue="security" className="flex flex-col gap-4">
          <Tabs.List aria-label="Seções das configurações" className="flex gap-1 border-b border-ink-300">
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
            <ConflictNotice show={conflict === "security"} />
            <SecurityTab
              key={data.versions.security}
              params={data.security}
              version={data.versions.security}
              onSaved={(security, version) =>
                setData("security", { ...data, security, versions: { ...data.versions, security: version } })
              }
              onConflict={onConflict("security")}
            />
          </Tabs.Content>
          <Tabs.Content value="access">
            <ConflictNotice show={conflict === "access"} />
            <IpRangesTab
              key={data.versions.ipRanges}
              ranges={data.ipRanges}
              version={data.versions.ipRanges}
              currentIp={data.currentIp}
              onSaved={(ipRanges, version) =>
                setData("access", { ...data, ipRanges, versions: { ...data.versions, ipRanges: version } })
              }
              onConflict={onConflict("access")}
            />
          </Tabs.Content>
          <Tabs.Content value="site">
            <ConflictNotice show={conflict === "site"} />
            <SiteTab
              key={data.versions.site}
              name={data.site.name}
              version={data.versions.site}
              onSaved={(name, version) =>
                setData("site", { ...data, site: { name }, versions: { ...data.versions, site: version } })
              }
              onConflict={onConflict("site")}
            />
          </Tabs.Content>
        </Tabs.Root>
      ) : !error ? (
        <p role="status" className="text-ink-700">
          Carregando…
        </p>
      ) : null}
    </section>
  );
}
