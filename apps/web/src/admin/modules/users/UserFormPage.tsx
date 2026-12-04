import { resetPasswordResponseSchema, roleOptionsSchema, type UserDto, userDtoSchema } from "@nexhub/shared";
import { Copy, KeyRound, Trash2, UserCheck, UserX } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { navigate, type Params } from "../../../router/index.ts";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  FormErrors,
  PasswordField,
  Select,
  TextField,
  useToast,
} from "../../../ui/index.ts";
import { ApiError, describeError } from "../../api/client.ts";
import { useMe, useSession } from "../../session.tsx";
import { formatDateTime, Loading, PageHeader, type Problem, ProblemAlert, useLoad } from "../common.tsx";
import { STATUS_LABEL } from "./UsersPage.tsx";

/**
 * Cadastro e edição de usuário (T079): dados da conta, perfil, desativar/reativar, senha
 * temporária exibida uma única vez e exclusão. Botões aparecem só com a permissão (FR-026); o
 * servidor confere de novo (FR-025).
 */

const LABELS = {
  username: "Usuário",
  displayName: "Nome",
  email: "E-mail",
  roleId: "Perfil",
  password: "Senha inicial",
};

type Confirm = "disable" | "enable" | "reset" | "delete" | null;

export default function UserFormPage({ params }: { params: Params }) {
  const isNew = params.id === undefined;
  const id = Number(params.id);
  const { api, can, refresh } = useSession();
  const [temporary, setTemporary] = useState<string | null>(null);
  const me = useMe();
  const toast = useToast();

  const user = useLoad(
    useCallback(
      () => (isNew ? Promise.resolve(null) : api.get(`/users/${id}`, userDtoSchema)),
      [api, id, isNew],
    ),
  );
  const roles = useLoad(useCallback(() => api.get("/users/role-options", roleOptionsSchema), [api]));

  if (!isNew && (user.problem || (!user.data && user.busy))) {
    return (
      <section className="flex flex-col gap-4">
        <PageHeader title="Usuário" />
        {user.problem ? <ProblemAlert problem={user.problem} /> : <Loading />}
      </section>
    );
  }
  if (roles.busy && !roles.data) return <Loading />;

  return (
    <>
      <UserForm
        // remonta o formulário quando os dados mudam (ex.: após salvar ou desativar)
        key={user.data ? `${user.data.id}:${user.data.version}` : "novo"}
        user={user.data}
        roleOptions={(roles.data?.items ?? []).filter(
          (r) => me.isAdmin || !r.isSystem || r.id === user.data?.role.id,
        )}
        canEdit={isNew ? can("access.users", "create") : can("access.users", "edit")}
        canDelete={can("access.users", "delete")}
        onSaved={(u, created) => {
          toast({ title: created ? "Usuário criado" : "Alterações salvas", variant: "success" });
          if (created) navigate(`/admin/usuarios/${u.id}`, { replace: true });
          else user.setData(u);
          // a própria conta: nome e perfil no cabeçalho e o menu (permissões) vêm da sessão
          if (u.id === me.user.id) refresh().catch(() => {});
        }}
        onReload={user.reload}
        onTemporary={setTemporary}
      />
      {temporary ? <TemporaryPasswordDialog password={temporary} onClose={() => setTemporary(null)} /> : null}
    </>
  );
}

/** Senha temporária exibida uma única vez (FR-018). */
function TemporaryPasswordDialog({ password, onClose }: { password: string; onClose: () => void }) {
  const toast = useToast();
  return (
    <Dialog
      open
      role="alertdialog"
      onClose={() => onClose()}
      title="Senha temporária"
      description="Anote ou copie agora: ela não aparece de novo. Entregue-a pessoalmente."
      footer={<Button onClick={() => onClose()}>Já anotei</Button>}
    >
      <p className="flex items-center gap-2">
        <code className="rounded bg-ink-100 px-3 py-2 font-mono text-lg tracking-wide text-ink-900">
          {password}
        </code>
        <Button
          variant="ghost"
          aria-label="Copiar senha temporária"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(password);
              toast({ title: "Senha copiada", variant: "success" });
            } catch {
              toast({
                title: "Não foi possível copiar",
                description: "Selecione e copie manualmente.",
                variant: "error",
              });
            }
          }}
        >
          <Copy aria-hidden="true" className="size-4" />
        </Button>
      </p>
    </Dialog>
  );
}

function UserForm({
  user,
  roleOptions,
  canEdit,
  canDelete,
  onSaved,
  onReload,
  onTemporary,
}: {
  user: UserDto | null;
  roleOptions: { id: number; name: string; isSystem: boolean }[];
  canEdit: boolean;
  canDelete: boolean;
  onSaved: (u: UserDto, created: boolean) => void;
  onReload: () => void;
  /** A senha temporária fica com a página: o formulário remonta quando a versão muda. */
  onTemporary: (password: string) => void;
}) {
  const { api } = useSession();
  const me = useMe();
  const toast = useToast();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [roleId, setRoleId] = useState(user ? String(user.role.id) : "");
  const [password, setPassword] = useState("");
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [fieldsRef, setFieldsRef] = useState<string | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);

  // conta de administrador só é gerenciada por administrador (o servidor recusa com 403)
  const locked = Boolean(user?.role.isSystem && !me.isAdmin);
  const editable = canEdit && !locked;
  const self = user?.id === me.user.id;

  function fail(err: unknown) {
    if (err instanceof ApiError && err.fields) {
      setFields(err.fields);
      setFieldsRef(err.ref);
    } else setProblem(describeError(err));
    if (err instanceof ApiError && err.reason === "version_mismatch") onReload();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    if (!user && !/^[a-z0-9._-]{3,40}$/.test(username.trim().toLowerCase())) {
      problems.username = "Use de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.";
    }
    if (!displayName.trim()) problems.displayName = "Informe o nome.";
    if (!roleId) problems.roleId = "Escolha um perfil.";
    if (!user && !password) problems.password = "Informe a senha inicial.";
    setFieldsRef(undefined);
    if (Object.keys(problems).length > 0) {
      setFields(problems);
      return;
    }
    setFields(undefined);
    setProblem(null);
    setBusy(true);
    try {
      if (user) {
        const body: Record<string, unknown> = { version: user.version };
        if (displayName.trim() !== user.displayName) body.displayName = displayName.trim();
        if ((email.trim() || null) !== user.email) body.email = email.trim();
        if (Number(roleId) !== user.role.id) body.roleId = Number(roleId);
        onSaved(await api.patch(`/users/${user.id}`, body, userDtoSchema), false);
      } else {
        const body = {
          username: username.trim().toLowerCase(),
          displayName: displayName.trim(),
          email: email.trim(),
          roleId: Number(roleId),
          password,
        };
        onSaved(await api.post("/users", body, userDtoSchema), true);
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function act() {
    if (!user || !confirm) return;
    setBusy(true);
    setProblem(null);
    try {
      if (confirm === "disable" || confirm === "enable") {
        const status = confirm === "disable" ? "disabled" : "active";
        onSaved(
          await api.patch(`/users/${user.id}`, { status, version: user.version }, userDtoSchema),
          false,
        );
      } else if (confirm === "reset") {
        const res = await api.post(
          `/users/${user.id}/reset-password`,
          undefined,
          resetPasswordResponseSchema,
        );
        onTemporary(res.temporaryPassword);
        onReload();
      } else {
        await api.delete(`/users/${user.id}`);
        toast({ title: "Usuário excluído", variant: "success" });
        navigate("/admin/usuarios");
      }
      setConfirm(null);
    } catch (err) {
      setConfirm(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const title = user ? user.displayName : "Novo usuário";
  const dialog: Record<Exclude<Confirm, null>, { title: string; description: string; action: string }> = {
    disable: {
      title: "Desativar conta?",
      description: `${user?.displayName ?? ""} sai do painel na hora e não consegue entrar enquanto a conta estiver desativada.`,
      action: "Desativar",
    },
    enable: {
      title: "Reativar conta?",
      description: "A pessoa volta a poder entrar no painel.",
      action: "Reativar",
    },
    reset: {
      title: "Gerar senha temporária?",
      description:
        "A senha atual deixa de valer e as sessões abertas da conta são encerradas. A senha temporária aparece uma única vez; no próximo acesso o painel exige uma senha nova.",
      action: "Gerar senha",
    },
    delete: {
      title: "Excluir usuário?",
      description: `A conta ${user?.username ?? ""} é removida de vez. Para só bloquear o acesso, use Desativar.`,
      action: "Excluir",
    },
  };

  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <PageHeader title={title} />
      <p>
        <a className="text-brand-800 underline" href="#/admin/usuarios">
          Voltar para a lista de usuários
        </a>
      </p>
      {user ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm text-ink-800">
          <dt className="font-medium">Usuário</dt>
          <dd>{user.username}</dd>
          <dt className="font-medium">Situação</dt>
          <dd>
            {STATUS_LABEL[user.status]}
            {user.mustChangePassword ? " · troca de senha pendente" : ""}
          </dd>
          <dt className="font-medium">Último acesso</dt>
          <dd>{formatDateTime(user.lastLoginAt)}</dd>
        </dl>
      ) : null}
      {locked ? (
        <Alert variant="info">Contas de administrador só podem ser alteradas por um administrador.</Alert>
      ) : null}
      <ProblemAlert problem={problem} />

      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormErrors errors={fields} labels={LABELS} reference={fieldsRef} />
        {!user ? (
          <TextField
            id="username"
            label="Usuário"
            hint="Usado para entrar. De 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado. Não pode ser trocado depois."
            required
            autoCapitalize="off"
            spellCheck={false}
            autoComplete="off"
            value={username}
            error={fields?.username}
            onChange={(e) => setUsername(e.target.value)}
          />
        ) : null}
        <TextField
          id="displayName"
          label="Nome"
          required
          maxLength={120}
          readOnly={!editable}
          value={displayName}
          error={fields?.displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <TextField
          id="email"
          label="E-mail"
          hint="Opcional."
          type="email"
          maxLength={254}
          readOnly={!editable}
          value={email}
          error={fields?.email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Select
          id="roleId"
          label="Perfil"
          required
          disabled={!editable}
          value={roleId || undefined}
          onValueChange={setRoleId}
          error={fields?.roleId}
          options={roleOptions.map((r) => ({ value: String(r.id), label: r.name }))}
        />
        {!user ? (
          <PasswordField
            id="password"
            label="Senha inicial"
            hint="A pessoa troca esta senha no primeiro acesso."
            required
            autoComplete="new-password"
            value={password}
            error={fields?.password}
            onChange={(e) => setPassword(e.target.value)}
          />
        ) : null}
        {editable ? (
          <div>
            <Button type="submit" loading={busy}>
              {user ? "Salvar alterações" : "Criar usuário"}
            </Button>
          </div>
        ) : null}
      </form>

      {user && !locked && (canEdit || canDelete) ? (
        <div className="flex flex-wrap gap-2 border-t border-ink-300 pt-4">
          {canEdit && !self ? (
            user.status === "active" ? (
              <Button variant="secondary" onClick={() => setConfirm("disable")}>
                <UserX aria-hidden="true" className="size-4" />
                Desativar
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setConfirm("enable")}>
                <UserCheck aria-hidden="true" className="size-4" />
                Reativar
              </Button>
            )
          ) : null}
          {canEdit ? (
            <Button variant="secondary" onClick={() => setConfirm("reset")}>
              <KeyRound aria-hidden="true" className="size-4" />
              Gerar senha temporária
            </Button>
          ) : null}
          {canDelete && !self ? (
            <Button variant="danger" onClick={() => setConfirm("delete")}>
              <Trash2 aria-hidden="true" className="size-4" />
              Excluir
            </Button>
          ) : null}
        </div>
      ) : null}

      {confirm ? (
        <ConfirmDialog
          title={dialog[confirm].title}
          description={dialog[confirm].description}
          confirmLabel={dialog[confirm].action}
          danger={confirm === "delete" || confirm === "disable"}
          busy={busy}
          onConfirm={act}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </section>
  );
}
