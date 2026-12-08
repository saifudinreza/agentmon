// Tab Pengaturan (#145): tema, notifikasi, perangkat, panduan, dan memasangkan laptop baru, dikumpulkan di satu tempat
// seperti layar Pengaturan aplikasi native.
import { PairSection } from "../Home";
import { useI18n } from "../i18n/react";
import { NotificationsSection } from "../push/NotificationsSection";
import { useRelayEntries } from "../relay/RelayProvider";
import { useThemeChoice } from "../theme/useTheme";
import { Heading } from "../ui/Heading";
import { Link } from "../ui/Link";

function MenuLink({ to, children }: { to: string; children: string }) {
  return (
    <li className="border-b border-line/60 last:border-b-0">
      <Link to={to} className="flex min-h-12 items-center justify-between gap-3 px-4 font-semibold active:bg-raised">
        {children}
        <span aria-hidden="true" className="chevron" />
      </Link>
    </li>
  );
}

export function SettingsScreen({ focusHeading = false }: { focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries();
  const hasMachines = entries.some((e) => e.pairing.machines.length > 0);
  const { mode, cycle } = useThemeChoice();
  // Teks yang terlihat di tombol, misalnya "Tema: Terang".
  const themeLabel = t("theme.label", { mode: t(`theme.${mode}`) });

  return (
    <div className="flex flex-col gap-4">
      <Heading focus={focusHeading} className="text-[2rem] leading-none">
        {t("tab.settings")}
      </Heading>

      <ul className="overflow-hidden rounded-2xl border border-line bg-surface">
        <li>
          <button
            type="button"
            onClick={cycle}
            // Nama aksesibel HARUS memuat teks yang terlihat (WCAG 2.5.3), supaya "ketuk Tema Terang" menemukan tombolnya.
            aria-label={`${t("theme.toggle")}. ${themeLabel}`}
            className="flex min-h-12 w-full items-center justify-between gap-3 bg-transparent px-4 text-left font-semibold text-fg active:bg-raised"
          >
            {themeLabel}
            <span className="text-sm font-normal text-muted">{t("theme.tap")}</span>
          </button>
        </li>
      </ul>

      {/* Satu browser hanya bisa berlangganan ke satu kunci, jadi notifikasi terhubung ke relay pertama. */}
      {hasMachines && entries[0] && <NotificationsSection key={entries[0].pairing.relayUrl} entry={entries[0]} />}

      <ul className="overflow-hidden rounded-2xl border border-line bg-surface">
        {hasMachines && <MenuLink to="/devices">{t("devices.link")}</MenuLink>}
        <MenuLink to="/panduan">{t("guide.link")}</MenuLink>
      </ul>

      <PairSection />
    </div>
  );
}
