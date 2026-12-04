import { type IpRange, ipRangesPutResponseSchema, isCidr } from "@nexhub/shared";
import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Alert, Button, FormErrors, TextField, useToast } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { ProblemAlert, useSubmit } from "../common.tsx";

/**
 * Faixas de IP que podem usar o login e o painel (FR-010a/b). O servidor recusa uma lista que
 * bloqueie quem está salvando (`409 self_lockout`); aqui o aviso aparece antes, com o IP atual.
 */

export function IpRangesTab({
  ranges,
  version,
  currentIp,
  onSaved,
  onConflict,
}: {
  ranges: IpRange[];
  version: number;
  currentIp: string;
  onSaved: (r: IpRange[], version: number) => void;
  onConflict: () => void;
}) {
  const { api } = useSession();
  const toast = useToast();
  const [rows, setRows] = useState<IpRange[]>(ranges);
  const { fields, reference, setFields, busy, problem, run } = useSubmit({ onConflict });

  const update = (i: number, patch: Partial<IpRange>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    rows.forEach((r, i) => {
      if (!isCidr(r.cidr.trim()))
        problems[`ranges.${i}.cidr`] = `Faixa ${i + 1}: use o formato 192.168.0.0/16 ou fd00::/8.`;
    });
    if (rows.length === 0) problems.ranges = "Mantenha ao menos uma faixa.";
    if (Object.keys(problems).length > 0) {
      setFields(problems);
      return;
    }
    const body = {
      ranges: rows.map((r) => ({ cidr: r.cidr.trim(), description: r.description.trim() })),
      version,
    };
    const res = await run(() => api.put("/settings/ip-ranges", body, ipRangesPutResponseSchema));
    if (res) {
      onSaved(res.ipRanges, res.version);
      toast({ title: "Faixas de acesso salvas", variant: "success" });
    }
  }

  return (
    <form onSubmit={submit} className="flex max-w-3xl flex-col gap-4" noValidate>
      <Alert variant="info">
        Só endereços dentro destas faixas conseguem entrar no painel. O site público não é afetado. Seu
        endereço atual é <strong>{currentIp}</strong>: mantenha-o em alguma faixa para não perder o acesso. Se
        isso acontecer, rode <code>node setup.mjs reset-ip-ranges</code> no servidor.
      </Alert>
      <FormErrors
        errors={fields}
        reference={reference}
        // erro da lista inteira leva à primeira faixa (ou ao botão de adicionar, se não houver)
        fieldIds={{ ranges: rows.length > 0 ? "ranges.0.cidr" : "ranges-add" }}
      />
      <ProblemAlert problem={problem} />
      <ul className="flex flex-col gap-3">
        {rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: linhas editáveis sem id próprio; a ordem é a identidade
          <li key={i} className="flex items-end gap-3">
            <TextField
              id={`ranges.${i}.cidr`}
              label={`Faixa ${i + 1}`}
              value={r.cidr}
              error={fields?.[`ranges.${i}.cidr`]}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => update(i, { cidr: e.target.value })}
              className="w-56"
            />
            <TextField
              id={`ranges.${i}.description`}
              label={`Descrição da faixa ${i + 1}`}
              value={r.description}
              maxLength={120}
              onChange={(e) => update(i, { description: e.target.value })}
              className="flex-1"
            />
            <Button
              variant="ghost"
              aria-label={`Remover faixa ${i + 1}`}
              disabled={rows.length === 1}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-3">
        <Button
          id="ranges-add"
          variant="secondary"
          onClick={() => setRows([...rows, { cidr: "", description: "" }])}
        >
          <Plus aria-hidden="true" className="size-4" />
          Adicionar faixa
        </Button>
        <Button type="submit" loading={busy}>
          Salvar
        </Button>
      </div>
    </form>
  );
}
