import { sitePatchResponseSchema } from "@nexhub/shared";
import { type FormEvent, useState } from "react";
import { Button, FormErrors, TextField, useToast } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { ProblemAlert, useSubmit } from "../common.tsx";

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
  const { fields, reference, setFields, problem, busy, run } = useSubmit({ onConflict });
  const error = fields?.name;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) {
      setFields({ name: "Informe o nome do site." });
      return;
    }
    const res = await run(() =>
      api.patch("/settings/site", { name: value.trim(), version }, sitePatchResponseSchema),
    );
    if (res) {
      setValue(res.site.name);
      onSaved(res.site.name, res.version);
      toast({ title: "Nome do site salvo", variant: "success" });
    }
  }

  return (
    <form onSubmit={save} noValidate className="flex max-w-2xl flex-col gap-4">
      <FormErrors
        errors={error ? { name: error } : undefined}
        labels={{ name: "Nome do site" }}
        fieldIds={{ name: "site-name" }}
        reference={reference}
      />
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
