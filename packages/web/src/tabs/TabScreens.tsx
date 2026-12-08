// Layar utama tab Izin dan Riwayat (#145). Isinya memakai komponen yang sama dengan beranda, hanya disusun per tab.
import { ApprovalList } from "../approvals/ApprovalList";
import { RelaySection } from "../Home";
import { useI18n } from "../i18n/react";
import { useRelayEntries } from "../relay/RelayProvider";
import { Heading } from "../ui/Heading";

function NoMachines() {
  const { t } = useI18n();
  return <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-muted">{t("tabs.noMachines")}</p>;
}

/** Tab Izin: semua permintaan yang menunggu keputusan, dari semua laptop. */
export function ApprovalsScreen({ focusHeading = false }: { focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries().filter((e) => e.pairing.machines.length > 0);
  return (
    <div className="flex flex-col gap-4">
      <Heading focus={focusHeading} className="text-[2rem] leading-none">
        {t("tab.approvals")}
      </Heading>
      {entries.length === 0 ? <NoMachines /> : entries.map((entry) => <ApprovalList key={entry.pairing.relayUrl} entry={entry} />)}
    </div>
  );
}

/** Tab Riwayat: sesi agent per laptop; mengetuk sesi membuka timeline-nya. */
export function HistoryScreen({ focusHeading = false }: { focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries().filter((e) => e.pairing.machines.length > 0);
  return (
    <div className="flex flex-col gap-4">
      <Heading focus={focusHeading} className="text-[2rem] leading-none">
        {t("tab.history")}
      </Heading>
      {entries.length === 0 ? <NoMachines /> : entries.map((entry) => <RelaySection key={entry.pairing.relayUrl} entry={entry} />)}
    </div>
  );
}
