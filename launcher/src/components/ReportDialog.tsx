import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { api, errorMessage, type FriendPerson, type ReportReason } from "../core/api";
import { useFriends } from "../core/friends";
import { fetchMessages } from "../core/chat";
import { useT } from "../core/i18n";

const REASONS: ReportReason[] = ["harassment", "spam", "inappropriate", "name", "other"];

export function ReportDialog({ person, onClose, onDone }: { person: FriendPerson; onClose: () => void; onDone: (blocked: boolean) => void }) {
  const t = useT();
  const { account, keys, state } = useFriends();
  const [reason, setReason] = useState<ReportReason>("harassment");
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    try {
      // The messages this PC can read are attached; the server checks they are genuine.
      let evidence: { id: number; text: string; k: string }[] = [];
      if (account && keys) {
        const key = state?.friends.find((f) => f.uuid === person.uuid)?.key ?? null;
        const list = await fetchMessages(keys, account.id, person.uuid, key, 0).catch(() => []);
        evidence = list.flatMap((m) => (m.opened ? [{ id: m.id, text: m.opened.text, k: m.opened.k }] : [])).slice(-20);
      }
      await api.friendsReport(person.uuid, reason, details, evidence);
      if (alsoBlock) await api.friendsBlock(person.uuid, true);
      onDone(alsoBlock);
    } catch (e) { setError(errorMessage(e)); setBusy(false); }
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal report-form" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head" style={{ margin: 0 }}>
          <div className="row-title">{t("friends.reportTitle", { name: person.name })}</div>
          <button className="icon-btn" aria-label={t("common.cancel")} onClick={onClose}><X size={15} /></button>
        </div>
        <select className="select" value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
          {REASONS.map((r) => <option key={r} value={r}>{t(`friends.reason.${r}`)}</option>)}
        </select>
        <textarea className="field" rows={4} maxLength={500} placeholder={t("friends.reportDetails")} value={details} onChange={(e) => setDetails(e.target.value)} />
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>{t("friends.reportNotice")}</p>
        <label><input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} /> {t("friends.alsoBlock")}</label>
        {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
        <button className="btn primary" disabled={busy} onClick={() => void submit()}>{t("friends.reportSend")}</button>
      </div>
    </div>,
    document.body,
  );
}
