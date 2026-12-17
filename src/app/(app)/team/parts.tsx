"use client";

import { useState, useTransition } from "react";
import { reassignAll, resolveConflict, setActive, setRole } from "@/app/actions/team";
import { Button, Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { useDangerConfirm } from "@/components/confirm-danger";
import { ROLES } from "@/lib/picklists";

export function RoleSelect({ userId, role, disabled }: { userId: string; role: string; disabled: boolean }) {
  const { lang } = useT();
  const [pending, start] = useTransition();
  return (
    <Select
      defaultValue={role}
      disabled={disabled || pending}
      onChange={(e) => {
        const next = e.target.value;
        const name = ROLES.find((r) => r.value === next)?.[lang] ?? next;
        if (!confirm(lang === "it" ? `¿Cambiar el rol a "${name}"? Cambia al instante lo que esta persona ve y puede hacer.` : `Change the role to "${name}"? It changes at once what this person can see and do.`)) { e.target.value = role; return; }
        start(async () => { await setRole(userId, next); });
      }}
      className="w-auto py-1 text-xs"
    >
      {ROLES.map((r) => <option key={r.value} value={r.value}>{r[lang]}</option>)}
    </Select>
  );
}

export function ActiveToggle({ userId, name, active, disabled }: { userId: string; name: string; active: boolean; disabled: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [on, setOn] = useState(active);
  const { ask, dialog } = useDangerConfirm();
  return (
    <>
      {dialog}
      <input
        type="checkbox"
        checked={on}
        disabled={disabled || pending}
        onChange={async (e) => {
          const next = e.target.checked;
          // Switching someone off locks them out at once: ask twice. Their records stay, nothing is deleted.
          if (!next && !(await ask({
            title: L(`Deactivate ${name}?`, `¿Desactivar a ${name}?`),
            body: L("They are signed out and can't open the CRM any more. Their contacts, companies and history stay; hand them to someone with “Reassign all records” below.", "Se cierra su sesión y ya no puede abrir el CRM. Contactos, empresas e historial se quedan; pásalos a alguien con “Reasignar todos los registros” abajo."),
            confirmLabel: L("Deactivate", "Desactivar"),
            undoable: true,
          }))) return;
          setOn(next);
          start(async () => { await setActive(userId, next); });
        }}
      />
    </>
  );
}

export function ReassignForm({ users }: { users: { id: string; full_name: string }[] }) {
  const { t, lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const { ask, dialog } = useDangerConfirm();
  const nameOf = (id: string) => users.find((u) => u.id === id)?.full_name ?? "";
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4 text-sm">
      {dialog}
      <span className="text-muted">{t.reassignAll}:</span>
      <Select value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto py-1 text-xs"><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select>
      <span className="text-muted">{t.to}</span>
      <Select value={to} onChange={(e) => setTo(e.target.value)} className="w-auto py-1 text-xs"><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select>
      <Button
        size="sm"
        variant="secondary"
        disabled={!from || !to || from === to || pending}
        onClick={async () => {
          const ok = await ask({
            title: L(`Move everything ${nameOf(from)} added to ${nameOf(to)}?`, `¿Mover todo lo que agregó ${nameOf(from)} a ${nameOf(to)}?`),
            body: L(`All of ${nameOf(from)}'s contacts, companies and open tasks become ${nameOf(to)}'s. There is no button to move them back one by one.`, `Todos los contactos, empresas y tareas abiertas de ${nameOf(from)} pasan a ${nameOf(to)}. No hay un botón para devolverlos uno por uno.`),
            confirmLabel: L("Reassign all records", "Reasignar todos los registros"),
          });
          if (ok) start(async () => { const r = await reassignAll(from, to); setMsg(r.error ?? `✓ ${r.moved}`); });
        }}
      >OK</Button>
      <span className="text-xs text-muted">{msg}</span>
    </div>
  );
}

export function ConflictButtons({ id }: { id: string }) {
  const { t } = useT();
  const [pending, start] = useTransition();
  return (
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => { await resolveConflict(id, "kept"); })}>{t.keepOwner}</Button>
      <Button size="sm" disabled={pending} onClick={() => start(async () => { await resolveConflict(id, "transferred"); })}>{t.transfer}</Button>
    </div>
  );
}

export function ApproveButton({ userId, disabled }: { userId: string; disabled: boolean }) {
  const { lang } = useT();
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  if (done) return <span className="text-sm font-medium text-emerald-700">{lang === "it" ? "Aprobado" : "Approved"}</span>;
  return (
    <Button size="sm" disabled={disabled || pending} onClick={() => start(async () => { await setActive(userId, true); setDone(true); })}>
      {lang === "it" ? "Aprobar" : "Approve"}
    </Button>
  );
}
