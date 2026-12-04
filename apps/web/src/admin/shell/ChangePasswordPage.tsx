import { type FormEvent, useState } from "react";
import { navigate } from "../../router/index.ts";
import { Alert, Button, FormErrors, PasswordField, useToast } from "../../ui/index.ts";
import { ProblemAlert, useSubmit } from "../modules/common.tsx";
import { useMe, useSession } from "../session.tsx";
import { useLogout } from "./useLogout.ts";

/**
 * Troca de senha (T068): obrigatória no primeiro acesso ou após senha temporária, e voluntária
 * pelo menu do usuário. Mostra a política vigente enquanto a pessoa digita (FR-016/017).
 */

const LABELS = { currentPassword: "Senha atual", newPassword: "Nova senha", confirm: "Confirmação" };

export function ChangePasswordPage({ mandatory }: { mandatory: boolean }) {
  const { api, refresh } = useSession();
  const { logout, busy: leaving } = useLogout();
  const me = useMe();
  const toast = useToast();
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [confirm, setConfirm] = useState("");
  const { fields, reference, setFields, problem, setProblem, busy, run } = useSubmit();

  const min = me.passwordPolicy.minLength;
  const length = [...newPassword].length;
  const longEnough = length >= min;
  const matches = newPassword !== "" && newPassword === confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    const local: Record<string, string> = {};
    if (!currentPassword) local.currentPassword = "Informe a senha atual.";
    if (!longEnough) local.newPassword = `A senha deve ter no mínimo ${min} caracteres.`;
    if (!matches) local.confirm = "A confirmação não confere com a nova senha.";
    if (Object.keys(local).length > 0) {
      setFields(local);
      return;
    }
    // a sessão recarregada tira a troca obrigatória; falha ao recarregar também aparece como erro
    const done = await run(async () => {
      await api.post("/auth/password", { currentPassword, newPassword }, null);
      await refresh();
      return true;
    });
    if (!done) return;
    toast({
      title: "Senha alterada",
      description: "As outras sessões abertas foram encerradas.",
      variant: "success",
    });
    navigate("/admin", { replace: true });
  }

  return (
    <section className="mx-auto flex max-w-md flex-col gap-4">
      <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900">
        {mandatory ? "Defina uma nova senha" : "Trocar senha"}
      </h1>
      {mandatory ? (
        <Alert variant="warning">Antes de continuar, troque a senha recebida por uma só sua.</Alert>
      ) : null}
      <FormErrors errors={fields} labels={LABELS} reference={reference} />
      <ProblemAlert problem={problem} />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <PasswordField
          id="currentPassword"
          label={LABELS.currentPassword}
          autoComplete="current-password"
          required
          value={currentPassword}
          error={fields?.currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <PasswordField
          id="newPassword"
          label={LABELS.newPassword}
          autoComplete="new-password"
          required
          value={newPassword}
          error={fields?.newPassword}
          hint={`No mínimo ${min} caracteres. Senhas muito comuns são recusadas. Uma frase longa é uma boa escolha.`}
          onChange={(e) => setNew(e.target.value)}
        />
        <p className={longEnough ? "text-sm text-green-800" : "text-sm text-ink-700"} aria-live="polite">
          {longEnough ? "Tamanho mínimo atingido." : `${length} de ${min} caracteres.`}
        </p>
        <PasswordField
          id="confirm"
          label={LABELS.confirm}
          autoComplete="new-password"
          required
          value={confirm}
          error={fields?.confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <div className="flex gap-3">
          <Button type="submit" loading={busy}>
            Salvar nova senha
          </Button>
          {mandatory ? (
            <Button variant="ghost" loading={leaving} onClick={() => logout()}>
              Sair
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => navigate("/admin")}>
              Cancelar
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
