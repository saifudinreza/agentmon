// Tab Pengaturan (#145): tema, notifikasi, perangkat, panduan, dan memasangkan laptop baru, dikumpulkan di satu tempat
// seperti layar Pengaturan aplikasi native.
import type { ReactNode } from "react";
import { PairSection } from "../Home";
import { useI18n } from "../i18n/react";
import { NotificationsSection } from "../push/NotificationsSection";
import { useRelayEntries } from "../relay/RelayProvider";
import { THEME_MODES } from "../theme/theme";
import { useThemeChoice } from "../theme/useTheme";
import { Heading } from "../ui/Heading";
import { Link } from "../ui/Link";

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function MenuLink({ to, icon, children }: { to: string; icon: ReactNode; children: string }) {
  return (
    <li className="border-b border-line/40 last:border-b-0">
      <Link to={to} className="flex min-h-13 items-center gap-3 px-4 font-semibold active:bg-raised">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-muted">
          {icon}
        </svg>
        <span className="flex-1">{children}</span>
        <span aria-hidden="true" className="chevron" />
      </Link>
    </li>
  );
}

/** Pilihan tema: tiga tombol berdampingan. Tombol radio asli, jadi pembaca layar menyebut "Tema, Terang, terpilih, 2 dari 3". */
function ThemePicker() {
  const { t } = useI18n();
  const { mode, set } = useThemeChoice();
  return (
    <fieldset className="panel flex items-center justify-between gap-3 px-4 py-3">
      <legend className="float-left font-semibold">{t("theme.title")}</legend>
      <div className="flex rounded-full border-2 border-line bg-bg p-0.5">
        {THEME_MODES.map((option) => (
          <label
            key={option}
            className="relative flex min-h-9 cursor-pointer items-center rounded-full px-3 text-sm font-semibold text-muted has-checked:bg-fg has-checked:text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
          >
            <input type="radio" name="theme" value={option} checked={mode === option} onChange={() => set(option)} className="sr-only" />
            {t(`theme.${option}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function SettingsScreen({ focusHeading = false }: { focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries();
  const hasMachines = entries.some((e) => e.pairing.machines.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <Heading focus={focusHeading} className="page-title">
        {t("tab.settings")}
      </Heading>

      <ThemePicker />

      {/* Satu browser hanya bisa berlangganan ke satu kunci, jadi notifikasi terhubung ke relay pertama. */}
      {hasMachines && entries[0] && <NotificationsSection key={entries[0].pairing.relayUrl} entry={entries[0]} />}

      <ul className="panel overflow-hidden">
        {hasMachines && (
          <MenuLink
            to="/devices"
            icon={
              <>
                <rect {...stroke} x="7" y="2.5" width="10" height="19" rx="2.2" />
                <path {...stroke} d="M11 18.5h2" />
              </>
            }
          >
            {t("devices.link")}
          </MenuLink>
        )}
        <MenuLink
          to="/panduan"
          icon={
            <>
              <path {...stroke} d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" />
              <path {...stroke} d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" />
            </>
          }
        >
          {t("guide.link")}
        </MenuLink>
      </ul>

      <PairSection />
    </div>
  );
}
