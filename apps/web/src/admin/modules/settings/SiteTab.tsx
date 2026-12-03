import { sitePatchResponseSchema } from "@mi/shared";
import { type FormEvent, useState } from "react";
import { Button, FormErrors, TextField, useToast } from "../../../ui/index.ts";
import { ApiError, describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { type Problem, ProblemAlert } from "../common.tsx";

/** Nome do site (US6, T108): aparece no site público, no título das abas e no app instalado (PWA). */
export function SiteTab({
  name,
  version,
  onSaved,
  onConflict,
}: {
  name: string;
  version: number;
  onSaved: (name: string, version: number) => void;
  onConflict: () => void;
}) {
  const { api } = useSession();
  const toast = useToast();
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) {
      setError("Informe o nome do site.");
      return;
    }
    setBusy(true);
    setError(undefined);
    setProblem(null);
    try {
      const res = await api.patch("/settings/site", { name: value.trim(), version }, sitePatchResponseSchema);
      setValue(res.site.name);
      onSaved(res.site.name, res.version);
      toast({ title: "Nome do site salvo", variant: "success" });
    } catch (err) {
      if (err instanceof ApiError && err.fields?.name) setError(err.fields.name);
      else setProblem(describeError(err));
      if (err instanceof ApiError && err.reason === "version_mismatch") onConflict();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="flex max-w-2xl flex-col gap-4">
      <FormErrors errors={error ? { name: error } : undefined} labels={{ name: "Nome do site" }} />
      <ProblemAlert problem={problem} />
      <TextField
        id="site-name"
        label="Nome do site"
        hint="Aparece na página inicial, no título das abas do navegador e no app instalado no celular."
        required
        maxLength={120}
        value={value}
        error={error}
        onChange={(e) => setValue(e.target.value)}
      />
      <div>
        <Button type="submit" loading={busy}>
          Salvar nome
        </Button>
      </div>
    </form>
  );
}
