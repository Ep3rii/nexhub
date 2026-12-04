import { type SecurityParams, securityPatchResponseSchema } from "@nexhub/shared";
import { type FormEvent, useState } from "react";
import { Alert, Button, FormErrors, TextField, useToast } from "../../../ui/index.ts";
import { ApiError, describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";

/** Parâmetros de login e sessão com os limites de FR-016a. */

interface FieldDef {
  key: keyof SecurityParams;
  label: string;
  min: number;
  max: number;
  unit: string;
  hint: string;
}

const FIELDS: FieldDef[] = [
  {
    key: "idleMinutes",
    label: "Sessão encerra após inatividade de",
    min: 15,
    max: 1440,
    unit: "minutos",
    hint: "De 15 minutos a 24 horas (1440). Padrão: 480 (8 horas).",
  },
  {
    key: "maxSessionHours",
    label: "Duração máxima da sessão",
    min: 1,
    max: 720,
    unit: "horas",
    hint: "De 1 hora a 30 dias (720). Padrão: 168 (7 dias).",
  },
  {
    key: "maxAttempts",
    label: "Tentativas de login antes do bloqueio",
    min: 3,
    max: 10,
    unit: "tentativas",
    hint: "De 3 a 10. Padrão: 5.",
  },
  {
    key: "lockWindowMinutes",
    label: "Janela de contagem e duração do bloqueio",
    min: 5,
    max: 60,
    unit: "minutos",
    hint: "De 5 a 60. Padrão: 15.",
  },
  {
    key: "minPasswordLength",
    label: "Tamanho mínimo da senha",
    min: 10,
    max: 64,
    unit: "caracteres",
    hint: "De 10 a 64. Padrão: 12. Vale na próxima troca de senha.",
  },
];

const LABELS = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));

export function SecurityTab({
  params,
  version,
  onSaved,
  onConflict,
}: {
  params: SecurityParams;
  version: number;
  onSaved: (p: SecurityParams, version: number) => void;
  onConflict: () => void;
}) {
  const { api } = useSession();
  const toast = useToast();
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(FIELDS.map((f) => [f.key, String(params[f.key])])) as Record<
        keyof SecurityParams,
        string
      >,
  );
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [error, setError] = useState<ReturnType<typeof describeError> | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    const patch: Partial<SecurityParams> = {};
    for (const f of FIELDS) {
      const n = Number(values[f.key]);
      if (!Number.isInteger(n) || n < f.min || n > f.max)
        problems[f.key] = `Informe um número inteiro de ${f.min} a ${f.max}.`;
      else if (n !== params[f.key]) patch[f.key] = n;
    }
    if (Object.keys(problems).length > 0) {
      setFields(problems);
      return;
    }
    setFields(undefined);
    setError(null);
    if (Object.keys(patch).length === 0) {
      toast({ title: "Nada a salvar", variant: "info" });
      return;
    }
    setBusy(true);
    try {
      const res = await api.patch("/settings/security", { ...patch, version }, securityPatchResponseSchema);
      onSaved(res.security, res.version);
      toast({
        title: "Parâmetros de segurança salvos",
        description: "Valem a partir da próxima ação.",
        variant: "success",
      });
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFields(err.fields);
      else setError(describeError(err));
      if (err instanceof ApiError && err.reason === "version_mismatch") onConflict();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4" noValidate>
      <FormErrors errors={fields} labels={LABELS} />
      {error ? (
        <Alert variant="error" reference={error.reference}>
          {error.message}
        </Alert>
      ) : null}
      {FIELDS.map((f) => (
        <TextField
          key={f.key}
          id={f.key}
          label={`${f.label} (${f.unit})`}
          type="number"
          inputMode="numeric"
          min={f.min}
          max={f.max}
          step={1}
          required
          hint={f.hint}
          error={fields?.[f.key]}
          value={values[f.key]}
          onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
        />
      ))}
      <div>
        <Button type="submit" loading={busy}>
          Salvar
        </Button>
      </div>
    </form>
  );
}
