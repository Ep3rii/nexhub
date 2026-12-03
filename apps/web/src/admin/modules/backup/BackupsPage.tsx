import {
  type BackupKind,
  type BackupListResponse,
  type BackupRun,
  backupListResponseSchema,
  backupScheduleResponseSchema,
  backupStartResponseSchema,
  backupUploadResponseSchema,
  restoreStartResponseSchema,
} from "@mi/shared";
import {
  CloudUpload,
  DatabaseBackup,
  Download,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  type Column,
  Dialog,
  FormErrors,
  PasswordField,
  Table,
  TextField,
  useToast,
} from "../../../ui/index.ts";
import { API_BASE, ApiError, describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { formatDateTime, PageHeader, type Problem, ProblemAlert, useLoad } from "../common.tsx";

/**
 * Backups (T095, FR-040–046): lista com situação e selo de procedência, gerar agora, baixar,
 * excluir, enviar arquivo, restaurar (confirmação digitada + senha; aviso extra para backup não
 * verificado), agendamento e retenção, troca da senha de backup e alerta de backup atrasado.
 */

const KIND_LABEL: Record<BackupKind, string> = {
  scheduled: "Automático",
  manual: "Manual",
  safety: "Segurança (antes de restaurar)",
  uploaded: "Enviado",
};
const STATUS_LABEL: Record<BackupRun["status"], string> = {
  running: "Em andamento",
  completed: "Concluído",
  failed: "Falhou",
};
const LOST_PASSWORD_WARNING =
  "Sem a senha de backup nenhum backup pode ser restaurado, nem por quem administra o servidor. Guarde-a em local seguro (por exemplo, um gerenciador de senhas).";

function formatSize(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2).replace(".", ",")} GB`;
}

type Pending = { kind: "restore"; run: BackupRun } | { kind: "delete"; run: BackupRun } | null;

export default function BackupsPage() {
  const { api } = useSession();
  const toast = useToast();
  const list = useLoad(useCallback(() => api.get("/backups", backupListResponseSchema), [api]));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [starting, setStarting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [restoring, setRestoring] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { reload } = list;

  // enquanto houver backup ou restauração em andamento, consulta o servidor: no fim de uma
  // restauração as sessões caem e o painel volta sozinho para o login
  const running = list.data?.running ?? false;
  useEffect(() => {
    if (!running && !restoring) return;
    const timer = setInterval(() => reload(), 2000);
    return () => clearInterval(timer);
  }, [running, restoring, reload]);

  async function startBackup() {
    setStarting(true);
    setProblem(null);
    try {
      await api.post("/backups", undefined, backupStartResponseSchema);
      toast({
        title: "Backup iniciado",
        description: "A lista atualiza sozinha ao terminar.",
        variant: "success",
      });
      await reload();
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setStarting(false);
    }
  }

  async function upload(file: File) {
    setUploading(true);
    setProblem(null);
    try {
      const res = await api.upload("/backups/upload", file, backupUploadResponseSchema);
      toast({
        title: "Arquivo recebido",
        description:
          res.signature === "valid"
            ? "Backup gerado por esta instalação."
            : "Backup não verificado: não foi gerado por esta instalação.",
        variant: "success",
      });
      await reload();
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function remove(run: BackupRun) {
    setProblem(null);
    try {
      await api.delete(`/backups/${run.id}`);
      toast({ title: "Backup excluído", variant: "success" });
      await reload();
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setPending(null);
    }
  }

  const columns: Column<BackupRun>[] = [
    { key: "date", header: "Data", rowHeader: true, render: (r) => formatDateTime(r.startedAt) },
    { key: "kind", header: "Tipo", render: (r) => KIND_LABEL[r.kind] },
    {
      key: "status",
      header: "Situação",
      render: (r) => (
        <span
          className={r.status === "failed" ? "text-red-800" : r.status === "running" ? "text-blue-900" : ""}
        >
          {STATUS_LABEL[r.status]}
          {r.error ? <span className="block text-xs text-slate-700">{r.error}</span> : null}
        </span>
      ),
    },
    { key: "size", header: "Tamanho", render: (r) => formatSize(r.sizeBytes), className: "text-right" },
    {
      key: "origin",
      header: "Procedência",
      render: (r) =>
        r.status !== "completed" ? (
          "—"
        ) : r.signature === "valid" ? (
          <span className="inline-flex items-center gap-1 text-green-800">
            <ShieldCheck aria-hidden="true" className="size-4" />
            Verificado
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-amber-900">
            <ShieldAlert aria-hidden="true" className="size-4" />
            Não verificado
          </span>
        ),
    },
    {
      key: "actions",
      header: "Ações",
      render: (r) =>
        r.status === "completed" ? (
          <div className="flex flex-wrap gap-2">
            <a
              href={`${API_BASE}/backups/${r.id}/download`}
              download
              className="inline-flex min-h-10 items-center gap-1 rounded-md border border-slate-400 px-3 text-sm text-slate-900 hover:bg-slate-100"
              aria-label={`Baixar backup de ${formatDateTime(r.startedAt)}`}
            >
              <Download aria-hidden="true" className="size-4" />
              Baixar
            </a>
            <Button
              variant="secondary"
              disabled={running}
              onClick={() => setPending({ kind: "restore", run: r })}
              aria-label={`Restaurar backup de ${formatDateTime(r.startedAt)}`}
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              Restaurar
            </Button>
            <Button
              variant="ghost"
              onClick={() => setPending({ kind: "delete", run: r })}
              aria-label={`Excluir backup de ${formatDateTime(r.startedAt)}`}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              Excluir
            </Button>
          </div>
        ) : r.status === "failed" ? (
          <Button
            variant="ghost"
            onClick={() => setPending({ kind: "delete", run: r })}
            aria-label={`Excluir registro de falha de ${formatDateTime(r.startedAt)}`}
          >
            Excluir registro
          </Button>
        ) : null,
    },
  ];

  return (
    <section className="flex flex-col gap-6">
      <PageHeader title="Backups">
        <Button onClick={startBackup} loading={starting} disabled={running || restoring}>
          <DatabaseBackup aria-hidden="true" className="size-4" />
          Gerar backup agora
        </Button>
        <Button variant="secondary" loading={uploading} onClick={() => fileInput.current?.click()}>
          <CloudUpload aria-hidden="true" className="size-4" />
          Enviar arquivo
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".mibk"
          className="sr-only"
          tabIndex={-1}
          aria-label="Arquivo de backup (.mibk)"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
          }}
        />
      </PageHeader>

      <AlertBanner data={list.data} />
      {restoring ? (
        <Alert variant="info" title="Restauração em andamento">
          O painel e o site ficam indisponíveis por alguns instantes. Ao terminar, todos (inclusive você)
          precisam entrar de novo.
        </Alert>
      ) : null}
      <ProblemAlert problem={problem ?? list.problem} />

      <Table
        caption="Backups disponíveis"
        columns={columns}
        rows={list.data?.items ?? []}
        rowKey={(r) => r.id}
        busy={list.busy && !list.data}
        emptyMessage="Nenhum backup ainda."
      />

      {list.data ? <ScheduleForm data={list.data} onSaved={reload} /> : null}
      <BackupPasswordForm />

      {pending?.kind === "delete" ? (
        <Dialog
          open
          role="alertdialog"
          onClose={() => setPending(null)}
          title="Excluir este backup?"
          description={`O arquivo de ${formatDateTime(pending.run.startedAt)} é apagado do servidor de vez. Baixe uma cópia antes, se precisar dele.`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setPending(null)}>
                Cancelar
              </Button>
              <Button variant="danger" onClick={() => remove(pending.run)}>
                Excluir
              </Button>
            </>
          }
        />
      ) : null}
      {pending?.kind === "restore" ? (
        <RestoreDialog
          run={pending.run}
          onClose={() => setPending(null)}
          onStarted={() => {
            setPending(null);
            setRestoring(true);
          }}
        />
      ) : null}
    </section>
  );
}

function AlertBanner({ data }: { data: BackupListResponse | null }) {
  if (!data?.alert) return null;
  return (
    <Alert
      variant="error"
      title={data.alert === "last_failed" ? "O último backup automático falhou" : "Backup atrasado"}
    >
      {data.alert === "last_failed"
        ? "Veja o registro na lista e gere um backup agora. Se a falha se repetir, verifique o espaço em disco do servidor."
        : `Não há backup concluído há mais de 2 dias (último: ${formatDateTime(data.lastSuccessAt)}). Gere um backup agora e confira o agendamento.`}
    </Alert>
  );
}

function RestoreDialog({
  run,
  onClose,
  onStarted,
}: {
  run: BackupRun;
  onClose: () => void;
  onStarted: () => void;
}) {
  const { api } = useSession();
  const [confirm, setConfirm] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const unverified = run.signature !== "valid";

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const problems: Record<string, string> = {};
    if (confirm !== "RESTAURAR") problems.confirm = "Digite RESTAURAR, em maiúsculas.";
    if (!password) problems.backupPassword = "Informe a senha de backup.";
    if (unverified && !accept)
      problems.acceptUnverified = "Confirme que quer restaurar um backup não verificado.";
    if (Object.keys(problems).length) {
      setFields(problems);
      return;
    }
    setBusy(true);
    setFields(undefined);
    setProblem(null);
    try {
      await api.post(
        `/backups/${run.id}/restore`,
        { confirm, backupPassword: password, ...(unverified ? { acceptUnverified: true } : {}) },
        restoreStartResponseSchema,
      );
      onStarted();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFields(err.fields);
      else setProblem(describeError(err));
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      role="alertdialog"
      onClose={onClose}
      title={`Restaurar o backup de ${formatDateTime(run.startedAt)}?`}
      description="Tudo volta a como estava nesse momento: usuários, perfis, configurações e arquivos. Antes, o sistema gera um backup de segurança do estado atual. O site fica em manutenção durante a restauração e todos precisam entrar de novo."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="danger" loading={busy} onClick={() => submit()}>
            Restaurar
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormErrors
          errors={fields}
          labels={{
            confirm: "Confirmação",
            backupPassword: "Senha de backup",
            acceptUnverified: "Backup não verificado",
          }}
        />
        <ProblemAlert problem={problem} />
        {unverified ? (
          <Alert variant="warning" title="Backup não verificado">
            Este arquivo não foi gerado por esta instalação (veio de outro servidor, ou a chave de assinatura
            mudou). Restaure só se você sabe de onde ele veio: um arquivo adulterado pode trazer usuários e
            permissões indevidos.
          </Alert>
        ) : null}
        <TextField
          id="restore-confirm"
          label="Digite RESTAURAR para confirmar"
          autoComplete="off"
          value={confirm}
          error={fields?.confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <PasswordField
          id="restore-password"
          label="Senha de backup"
          autoComplete="current-password"
          value={password}
          error={fields?.backupPassword}
          onChange={(e) => setPassword(e.target.value)}
        />
        {unverified ? (
          <Checkbox
            id="restore-accept"
            label="Entendo que este backup não foi gerado por esta instalação e quero restaurá-lo mesmo assim"
            checked={accept}
            onCheckedChange={setAccept}
          />
        ) : null}
      </form>
    </Dialog>
  );
}

function ScheduleForm({ data, onSaved }: { data: BackupListResponse; onSaved: () => void }) {
  const { api } = useSession();
  const toast = useToast();
  const [enabled, setEnabled] = useState(data.schedule.enabled);
  const [time, setTime] = useState(data.schedule.time);
  const [retention, setRetention] = useState(String(data.schedule.retentionDays));
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const days = Number(retention);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setFields({ retentionDays: "Informe de 1 a 365 dias." });
      return;
    }
    setBusy(true);
    setFields(undefined);
    setProblem(null);
    try {
      await api.put(
        "/backups/schedule",
        { enabled, time, retentionDays: days, version: data.scheduleVersion },
        backupScheduleResponseSchema,
      );
      toast({ title: "Agendamento salvo", variant: "success" });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFields(err.fields);
      else setProblem(describeError(err));
      if (err instanceof ApiError && err.reason === "version_mismatch") onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="agendamento"
      className="flex max-w-2xl flex-col gap-4 border-t border-slate-300 pt-6"
    >
      <h2 id="agendamento" className="text-lg font-semibold text-slate-900">
        Backup automático
      </h2>
      <form onSubmit={save} noValidate className="flex flex-col gap-4">
        <FormErrors errors={fields} labels={{ time: "Horário", retentionDays: "Guardar por" }} />
        <ProblemAlert problem={problem} />
        <Checkbox
          id="schedule-enabled"
          label="Gerar um backup todos os dias"
          checked={enabled}
          onCheckedChange={setEnabled}
        />
        <div className="flex flex-wrap gap-4">
          <TextField
            id="schedule-time"
            label="Horário"
            type="time"
            value={time}
            error={fields?.time}
            onChange={(e) => setTime(e.target.value)}
            className="w-40"
          />
          <TextField
            id="schedule-retention"
            label="Guardar por (dias)"
            hint="Vale só para os automáticos; os demais ficam até você excluir."
            type="number"
            min={1}
            max={365}
            value={retention}
            error={fields?.retentionDays}
            onChange={(e) => setRetention(e.target.value)}
            className="w-56"
          />
        </div>
        <div>
          <Button type="submit" loading={busy}>
            Salvar agendamento
          </Button>
        </div>
      </form>
    </section>
  );
}

function BackupPasswordForm() {
  const { api } = useSession();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    if (!current) problems.currentPassword = "Informe a senha de backup atual.";
    if (next.length < 12) problems.newPassword = "Use no mínimo 12 caracteres.";
    if (next !== confirm) problems.confirmPassword = "A confirmação não confere com a senha nova.";
    if (Object.keys(problems).length) {
      setFields(problems);
      return;
    }
    setBusy(true);
    setFields(undefined);
    setProblem(null);
    try {
      await api.put("/backups/password", { currentPassword: current, newPassword: next }, null);
      toast({
        title: "Senha de backup trocada",
        description: "Todos os backups desta instalação passam a abrir com a senha nova.",
        variant: "success",
      });
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFields(err.fields);
      else setProblem(describeError(err));
      setCurrent("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="senha-backup"
      className="flex max-w-2xl flex-col gap-4 border-t border-slate-300 pt-6"
    >
      <h2 id="senha-backup" className="text-lg font-semibold text-slate-900">
        Senha de backup
      </h2>
      <Alert variant="warning">{LOST_PASSWORD_WARNING}</Alert>
      <p className="text-slate-700">
        Ao trocar, todos os backups desta instalação passam a abrir com a senha nova. Quem tiver um arquivo
        antigo e a senha antiga não consegue abrir os backups gerados depois da troca.
      </p>
      <form onSubmit={save} noValidate className="flex flex-col gap-4">
        <FormErrors
          errors={fields}
          labels={{
            currentPassword: "Senha atual",
            newPassword: "Senha nova",
            confirmPassword: "Confirmação",
          }}
        />
        <ProblemAlert problem={problem} />
        <PasswordField
          id="backup-current"
          label="Senha de backup atual"
          autoComplete="current-password"
          value={current}
          error={fields?.currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <PasswordField
          id="backup-new"
          label="Senha nova"
          hint="No mínimo 12 caracteres; uma frase longa é mais fácil de lembrar."
          autoComplete="new-password"
          value={next}
          error={fields?.newPassword}
          onChange={(e) => setNext(e.target.value)}
        />
        <PasswordField
          id="backup-confirm"
          label="Confirmação da senha nova"
          autoComplete="new-password"
          value={confirm}
          error={fields?.confirmPassword}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <div>
          <Button type="submit" loading={busy}>
            Trocar senha de backup
          </Button>
        </div>
      </form>
    </section>
  );
}
