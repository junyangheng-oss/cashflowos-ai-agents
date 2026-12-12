'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { EDITABLE_TABS, LEVEL_LABEL, TAB_DEFS, levelOf, type Level, type RoleRow } from '@/lib/access'
import { deleteRole, saveRole } from '../../actions'

// One row per tab: Hidden / View only / View + Edit. Plus the three role-wide ticks.
export default function RoleForm({ role, inUse }: { role: RoleRow; inUse: boolean }) {
  const router = useRouter()
  const [label, setLabel] = useState(role.label)
  const [perms, setPerms] = useState<Record<string, Level>>(
    // View-only screens stored as "edit" are shown (and saved) as "view".
    Object.fromEntries(TAB_DEFS.map(t => {
      const l = levelOf(role.perms ?? {}, t.key)
      return [t.key, l === 'edit' && !EDITABLE_TABS.includes(t.key) ? 'view' : l]
    })),
  )
  const [allBranches, setAllBranches] = useState(role.all_branches)
  const [canApprove, setCanApprove] = useState(role.can_approve)
  const [isAdmin, setIsAdmin] = useState(role.is_admin)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, start] = useTransition()

  const save = () =>
    start(async () => {
      const r = await saveRole(role.key, { label, perms, all_branches: allBranches, can_approve: canApprove, is_admin: isAdmin })
      setMsg({ ok: r.ok, text: r.message })
      if (r.ok) router.refresh()
    })
  const remove = () =>
    start(async () => {
      if (!confirm(`Delete the role "${role.label}"?`)) return
      const r = await deleteRole(role.key)
      if (r.ok) router.push('/admin')
      else setMsg({ ok: false, text: r.message })
    })

  return (
    <div className="panel" style={{ maxWidth: 720 }}>
      <label className="field" style={{ maxWidth: 320 }}><span>Role name</span>
        <input className="login-input" value={label} onChange={e => setLabel(e.target.value)} />
      </label>

      <table className="tbl perm-tbl">
        <thead>
          <tr>
            <th>Tab</th>
            {(['hidden', 'view', 'edit'] as Level[]).map(l => <th key={l}>{LEVEL_LABEL[l]}</th>)}
          </tr>
        </thead>
        <tbody>
          {TAB_DEFS.map(t => {
            const editable = EDITABLE_TABS.includes(t.key)
            return (
              <tr key={t.key}>
                <td data-label="Tab">{t.label}</td>
                {(['hidden', 'view', 'edit'] as Level[]).map(l => {
                  const off = l === 'edit' && !editable
                  return (
                    <td key={l} data-label={LEVEL_LABEL[l]}>
                      <input
                        type="radio"
                        name={`perm-${t.key}`}
                        checked={perms[t.key] === l}
                        onChange={() => setPerms(p => ({ ...p, [t.key]: l }))}
                        disabled={off}
                        aria-label={`${t.label}: ${LEVEL_LABEL[l]}`}
                        title={off ? 'Nothing to edit on this tab — View is enough' : undefined}
                      />
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="cap" style={{ margin: '8px 0 18px' }}>
        “View + Edit” lets people change a row&apos;s status (and, with “All branches”, move it to another branch).
        Dashboard, Approvals, AI Employees and Vault are view-only screens.
      </p>

      <label className="tick"><input type="checkbox" checked={allBranches} onChange={e => setAllBranches(e.target.checked)} />
        <span><b>All branches</b> — sees every branch&apos;s records (otherwise only their own branch)</span>
      </label>
      <label className="tick"><input type="checkbox" checked={canApprove} onChange={e => setCanApprove(e.target.checked)} />
        <span><b>Can approve</b> — may press Approve / Reject on the Approvals tab</span>
      </label>
      <label className="tick"><input type="checkbox" checked={isAdmin} onChange={e => setIsAdmin(e.target.checked)} />
        <span><b>Admin tab</b> — may manage users and roles (give this to very few people)</span>
      </label>

      <div className="btnrow" style={{ marginTop: 16, alignItems: 'center' }}>
        <button className="btn" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save permissions'}</button>
        {role.key !== 'super_admin' ? (
          <button className="btn ghost" onClick={remove} disabled={pending || inUse}
            title={inUse ? 'Move everyone off this role first' : undefined}>Delete role</button>
        ) : null}
      </div>
      {msg ? <p className={msg.ok ? 'ok-msg' : 'login-error'}>{msg.text}</p> : null}
    </div>
  )
}
