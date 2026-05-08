import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Plus, Trash2, Sun, Moon, Save, Check, Settings2, Calendar as CalIcon,
  ChevronLeft, ChevronRight, X, AlertTriangle, FileWarning, Coffee,
  RotateCcw, Wallet, Layers, TrendingUp, Clock, Banknote, GitCompareArrows,
  Plane, LineChart, Target, ArrowRight, Brush, Eraser, Zap, Download,
  Upload, ArrowUpRight, ArrowDownRight, Minus, Briefcase, FileText, MoreVertical,
} from "lucide-react";

// ============================================================
// "Conto Aperto" v5 — versione professionale
// ============================================================

const STORAGE_KEY = "conto_aperto_v5";
const AUTOSAVE_DEBOUNCE_MS = 1000;

const DEFAULTS = {
  profileName: "Emanuele · GEA",
  contratto: {
    ccnl: "Trasporti / Spedizioni / Logistica",
    livello: "5",
    qualifica: "Socio Operaio",
    dataAssunzione: "2018-04-01",
  },
  voci: {
    retribuzioneBase: 10.34708,
    aumentoPerScattoOrario: 0.39660,
    rolExFest: 0.38851,
    edrCcnl: 0.13887,
  },
  scatti: { intervallo: 2, massimo: 5 },
  fissi: { edrFisso: 9.52, ebilog: 0.50 },
  contributi: { inps: 9.19, inpsCigs: 0.30, fis: 0.267 },
  irpef: { rataAddRegionale: 29.17, rataAddComunale: 11.96, irpefMensileStimata: 155.60 },
  ticket: { valore: 8, oreMinime: 4 },
  ratei: {
    ferieAnnueGG: 26,
    ferieAnnueOre: 208,
    rolAnnuoOre: 88,
    festAnnueOre: 32,
    aliquotaTFR: 7.41,
    rivalutazioneTFR: 1.5,
  },
  saldiIniziali: {
    ferieResidueOre: 14.00,
    rolResidueOre: 0.00,
    tfrAccumulato: 5447.70,
  },
  turniPattern: {
    settimanaCorrente: "pomeriggio",
    riferimento: "2026-05-04",
  },
};

// ----- Helpers -----
const fmtEUR = (n) =>
  new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", minimumFractionDigits: 2 })
    .format(Number.isFinite(n) ? n : 0);

const fmtH = (n, decimals = 1) =>
  `${(Number.isFinite(n) ? n : 0).toLocaleString("it-IT", {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  })}h`;

const fmtPct = (n) =>
  `${(Number.isFinite(n) ? n : 0).toLocaleString("it-IT", {
    minimumFractionDigits: 1, maximumFractionDigits: 1,
  })}%`;

const uid = () => Math.random().toString(36).slice(2, 9);

const ymd = (d) => {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};

const sameMonth = (date, ym) => {
  const [y, m] = ym.split("-").map(Number);
  return date.getFullYear() === y && date.getMonth() === m - 1;
};

const prevMonth = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

function calcolaScatti(dataAssunzione, dataRif, intervallo, massimo) {
  if (!dataAssunzione) return 0;
  const a = new Date(dataAssunzione);
  const r = new Date(dataRif);
  if (isNaN(a) || isNaN(r)) return 0;
  let anni = r.getFullYear() - a.getFullYear();
  const mDiff = r.getMonth() - a.getMonth();
  const dDiff = r.getDate() - a.getDate();
  if (mDiff < 0 || (mDiff === 0 && dDiff < 0)) anni -= 1;
  return Math.max(0, Math.min(massimo, Math.floor(anni / intervallo)));
}

function turnoPerData(date, pattern) {
  if (!pattern?.riferimento) return "pomeriggio";
  const dRif = new Date(pattern.riferimento);
  const dCur = new Date(date);
  const msPerWeek = 7 * 24 * 60 * 60 * 1000;
  const lunRif = new Date(dRif);
  lunRif.setDate(dRif.getDate() - ((dRif.getDay() + 6) % 7));
  const lunCur = new Date(dCur);
  lunCur.setDate(dCur.getDate() - ((dCur.getDay() + 6) % 7));
  const weeksDiff = Math.round((lunCur - lunRif) / msPerWeek);
  const isEven = ((weeksDiff % 2) + 2) % 2 === 0;
  return isEven ? pattern.settimanaCorrente
                : (pattern.settimanaCorrente === "pomeriggio" ? "mattino" : "pomeriggio");
}

const DAY_TYPES = {
  lavoro: { label: "Lavoro", short: "Lav", color: { l: "#1e4e6e", d: "#7aa8c4" } },
  ferie: { label: "Ferie", short: "Fer", color: { l: "#3a7a5e", d: "#7ec39c" } },
  rol: { label: "Permesso", short: "Per", color: { l: "#a87422", d: "#d6a76a" } },
  malattia: { label: "Malattia", short: "Mal", color: { l: "#a8453a", d: "#d18a7a" } },
  festivita: { label: "Festività", short: "Fes", color: { l: "#7a3a6e", d: "#b48aa8" } },
  riposo: { label: "Riposo", short: "Rip", color: { l: "#8a8278", d: "#5a544a" } },
};

const TURNI = {
  mattino: { label: "Mattino", short: "M" },
  pomeriggio: { label: "Pomeriggio", short: "P" },
  notte: { label: "Notte", short: "N" },
};

// Brush presets
const BRUSH_PRESETS = [
  { id: "ferie-8", type: "ferie", ore: 8, label: "Ferie", subtitle: "Giornata intera (8h)" },
  { id: "ferie-4", type: "ferie", ore: 4, label: "Ferie", subtitle: "Mezza giornata (4h)" },
  { id: "rol-2", type: "rol", ore: 2, label: "Permesso", subtitle: "Uscita anticipata (2h)" },
  { id: "rol-4", type: "rol", ore: 4, label: "Permesso", subtitle: "Mezza giornata (4h)" },
  { id: "rol-8", type: "rol", ore: 8, label: "Permesso", subtitle: "Giornata intera (8h)" },
  { id: "malattia", type: "malattia", ore: 8, label: "Malattia", subtitle: "Giornata di malattia" },
  { id: "festivita", type: "festivita", ore: 8, label: "Festività", subtitle: "Festivo retribuito" },
];

function generaGiorniMaggio2026() {
  const days = {};
  const seed = [
    { date: "2026-05-01", type: "festivita", note: "Festa dei lavoratori" },
    { date: "2026-05-04", type: "lavoro", turno: "pomeriggio", ore: 8 },
    { date: "2026-05-05", type: "lavoro", turno: "pomeriggio", ore: 8 },
    { date: "2026-05-06", type: "lavoro", turno: "pomeriggio", ore: 8 },
    { date: "2026-05-07", type: "lavoro", turno: "pomeriggio", ore: 8 },
    { date: "2026-05-08", type: "lavoro", turno: "pomeriggio", ore: 8 },
  ];
  seed.forEach((s) => { days[s.date] = { ...s, id: uid() }; });
  return days;
}

// ----- Donut chart (più sobrio) -----
function Donut({ segments, dark, centerLabel, centerValue, size = 200 }) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  const stroke = 24;
  const r = (size - stroke) / 2;
  const C = 2 * Math.PI * r;
  let acc = 0;
  const arcs = segments.map((s, i) => {
    const v = Math.max(0, s.value);
    const frac = total > 0 ? v / total : 0;
    const len = frac * C;
    acc += len;
    return { ...s, dasharray: `${len} ${C - len}`, dashoffset: -(acc - len), key: i };
  });

  return (
    <div className="relative flex items-center justify-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={dark ? "#23272e" : "#e8eaed"} strokeWidth={stroke} />
        {total > 0 && arcs.map((a) => (
          <circle key={a.key} cx={size / 2} cy={size / 2} r={r} fill="none"
            stroke={a.color} strokeWidth={stroke}
            strokeDasharray={a.dasharray} strokeDashoffset={a.dashoffset}
            style={{ transition: "stroke-dasharray 400ms ease" }} />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <div className="text-[10px] uppercase tracking-[0.18em] font-medium"
          style={{ color: dark ? "#8b9199" : "#6b7280" }}>{centerLabel}</div>
        <div className="text-2xl font-medium leading-none mt-1 tabular-nums"
          style={{ color: dark ? "#e8eaed" : "#0d1117" }}>{centerValue}</div>
      </div>
    </div>
  );
}

// ----- Inputs -----
function MoneyInput({ value, onChange, placeholder, dark, step = "0.01" }) {
  return (
    <div className="relative flex items-center">
      <span className="absolute left-3 text-sm z-10" style={{ color: dark ? "#8b9199" : "#6b7280" }}>€</span>
      <input type="number" inputMode="decimal" step={step} min="0"
        value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-full pl-7 pr-3 py-2 bg-transparent outline-none text-sm tabular-nums focus:ring-2 focus:ring-offset-0 transition-all"
        style={{
          color: dark ? "#e8eaed" : "#0d1117",
          background: dark ? "#0f1216" : "#ffffff",
          border: dark ? "1px solid #2a2f37" : "1px solid #d0d7de",
          borderRadius: 6,
          fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        }} />
    </div>
  );
}

function NumberInput({ value, onChange, placeholder, dark, suffix = "", step = "1" }) {
  return (
    <div className="relative flex items-center">
      <input type="number" inputMode="decimal" step={step} min="0"
        value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-full px-3 py-2 bg-transparent outline-none text-sm tabular-nums transition-all"
        style={{
          color: dark ? "#e8eaed" : "#0d1117",
          background: dark ? "#0f1216" : "#ffffff",
          border: dark ? "1px solid #2a2f37" : "1px solid #d0d7de",
          borderRadius: 6,
          paddingRight: suffix ? 36 : 12,
          fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        }} />
      {suffix && <span className="absolute right-3 text-xs" style={{ color: dark ? "#8b9199" : "#6b7280" }}>{suffix}</span>}
    </div>
  );
}

function TextInput({ value, onChange, placeholder, dark }) {
  return (
    <input type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
      className="w-full px-3 py-2 bg-transparent outline-none text-sm transition-all"
      style={{
        background: dark ? "#0f1216" : "#ffffff",
        color: dark ? "#e8eaed" : "#0d1117",
        border: dark ? "1px solid #2a2f37" : "1px solid #d0d7de",
        borderRadius: 6,
      }} />
  );
}

function DateInput({ value, onChange, dark }) {
  return (
    <input type="date" value={value} onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 bg-transparent outline-none text-sm tabular-nums"
      style={{
        background: dark ? "#0f1216" : "#ffffff",
        color: dark ? "#e8eaed" : "#0d1117",
        border: dark ? "1px solid #2a2f37" : "1px solid #d0d7de",
        borderRadius: 6,
        colorScheme: dark ? "dark" : "light",
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
      }} />
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em]" style={{ color: "#6b7280" }}>{label}</span>
        {hint && <span className="text-[10px]" style={{ color: "#8b9199" }}>{hint}</span>}
      </div>
      {children}
    </label>
  );
}

function Card({ children, T, dark, className = "", style = {} }) {
  return (
    <div className={`rounded-xl ${className}`}
      style={{
        background: T.cardBg,
        border: `1px solid ${T.line}`,
        ...style,
      }}>
      {children}
    </div>
  );
}

function CardHeader({ title, subtitle, accent, T, action }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4"
      style={{ borderBottom: `1px solid ${T.line}` }}>
      <div>
        <h3 className="text-base font-semibold tracking-tight" style={{ color: T.ink }}>{title}</h3>
        {subtitle && <p className="text-xs mt-0.5" style={{ color: T.ink2 }}>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

// ============================================================
// MAIN
// ============================================================
export default function App() {
  const [dark, setDark] = useState(false);
  const [profileName, setProfileName] = useState(DEFAULTS.profileName);
  const [contratto, setContratto] = useState(DEFAULTS.contratto);
  const [voci, setVoci] = useState(DEFAULTS.voci);
  const [scattiCfg, setScattiCfg] = useState(DEFAULTS.scatti);
  const [fissi, setFissi] = useState(DEFAULTS.fissi);
  const [contribCfg, setContribCfg] = useState(DEFAULTS.contributi);
  const [irpefCfg, setIrpefCfg] = useState(DEFAULTS.irpef);
  const [ticketCfg, setTicketCfg] = useState(DEFAULTS.ticket);
  const [rateiCfg, setRateiCfg] = useState(DEFAULTS.ratei);
  const [saldi, setSaldi] = useState(DEFAULTS.saldiIniziali);
  const [pattern, setPattern] = useState(DEFAULTS.turniPattern);

  const [meseCalcolo, setMeseCalcolo] = useState("2026-05");
  const [days, setDays] = useState(generaGiorniMaggio2026());
  const [richiami, setRichiami] = useState([]);
  const [cedoliniReali, setCedoliniReali] = useState({});

  const [activeTab, setActiveTab] = useState("calendario");
  const [showSettings, setShowSettings] = useState(false);
  const [showRichiamiPanel, setShowRichiamiPanel] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState(null); // 'saving' | 'saved' | null
  const [savedAt, setSavedAt] = useState(null);
  const [editDay, setEditDay] = useState(null);

  // Brush mode
  const [brushMode, setBrushMode] = useState(null); // null | preset | "eraser"
  const [showBrushHint, setShowBrushHint] = useState(false);

  const fileInputRef = useRef(null);
  const isInitialLoad = useRef(true);

  // Load initial
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p.profileName) setProfileName(p.profileName);
        if (p.contratto) setContratto({ ...DEFAULTS.contratto, ...p.contratto });
        if (p.voci) setVoci({ ...DEFAULTS.voci, ...p.voci });
        if (p.scattiCfg) setScattiCfg({ ...DEFAULTS.scatti, ...p.scattiCfg });
        if (p.fissi) setFissi({ ...DEFAULTS.fissi, ...p.fissi });
        if (p.contribCfg) setContribCfg({ ...DEFAULTS.contributi, ...p.contribCfg });
        if (p.irpefCfg) setIrpefCfg({ ...DEFAULTS.irpef, ...p.irpefCfg });
        if (p.ticketCfg) setTicketCfg({ ...DEFAULTS.ticket, ...p.ticketCfg });
        if (p.rateiCfg) setRateiCfg({ ...DEFAULTS.ratei, ...p.rateiCfg });
        if (p.saldi) setSaldi({ ...DEFAULTS.saldiIniziali, ...p.saldi });
        if (p.pattern) setPattern({ ...DEFAULTS.turniPattern, ...p.pattern });
        if (p.meseCalcolo) setMeseCalcolo(p.meseCalcolo);
        if (p.days) setDays(p.days);
        if (p.richiami) setRichiami(p.richiami);
        if (p.cedoliniReali) setCedoliniReali(p.cedoliniReali);
        if (p.dark !== undefined) setDark(p.dark);
        if (p.savedAt) setSavedAt(p.savedAt);
      }
    } catch (e) {}
    setTimeout(() => { isInitialLoad.current = false; }, 100);
  }, []);

  // Autosave (debounced)
  useEffect(() => {
    if (isInitialLoad.current) return;
    setAutosaveStatus("saving");
    const timer = setTimeout(() => {
      const payload = {
        profileName, contratto, voci, scattiCfg, fissi, contribCfg, irpefCfg, ticketCfg,
        rateiCfg, saldi, pattern, meseCalcolo, days, richiami, cedoliniReali, dark,
        savedAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        setSavedAt(payload.savedAt);
        setAutosaveStatus("saved");
        setTimeout(() => setAutosaveStatus(null), 1500);
      } catch (e) {
        setAutosaveStatus(null);
      }
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [profileName, contratto, voci, scattiCfg, fissi, contribCfg, irpefCfg, ticketCfg,
      rateiCfg, saldi, pattern, meseCalcolo, days, richiami, cedoliniReali, dark]);

  // ----- CALCOLI BASE -----
  const dataRif = useMemo(() => {
    const [y, m] = meseCalcolo.split("-").map(Number);
    return new Date(y, m, 0);
  }, [meseCalcolo]);

  const numScatti = useMemo(() => calcolaScatti(
    contratto.dataAssunzione, dataRif,
    Number(scattiCfg.intervallo) || 2, Number(scattiCfg.massimo) || 5
  ), [contratto.dataAssunzione, dataRif, scattiCfg]);

  const valoreScatti = (Number(voci.aumentoPerScattoOrario) || 0) * numScatti;
  const pagaOraria =
    (Number(voci.retribuzioneBase) || 0) + valoreScatti +
    (Number(voci.rolExFest) || 0) + (Number(voci.edrCcnl) || 0);

  const meseStats = useMemo(() => {
    const stat = {
      oreOrdinarie: 0, oreStraord: 0, oreFerie: 0, oreMalattia: 0,
      oreRol: 0, oreFestivita: 0, ticketCount: 0,
      perTipo: { lavoro: 0, ferie: 0, rol: 0, malattia: 0, festivita: 0, riposo: 0 },
    };
    Object.values(days).forEach((d) => {
      if (!sameMonth(new Date(d.date), meseCalcolo)) return;
      stat.perTipo[d.type] = (stat.perTipo[d.type] || 0) + 1;
      const ore = Number(d.ore) || 0;
      const oreStr = Number(d.oreStraord) || 0;
      if (d.type === "lavoro") {
        stat.oreOrdinarie += ore;
        stat.oreStraord += oreStr;
        if (ore >= (Number(ticketCfg.oreMinime) || 4)) stat.ticketCount += 1;
      } else if (d.type === "ferie") stat.oreFerie += ore || 8;
      else if (d.type === "malattia") stat.oreMalattia += ore || 8;
      else if (d.type === "rol") stat.oreRol += ore || 8;
      else if (d.type === "festivita") stat.oreFestivita += ore || 8;
    });
    return stat;
  }, [days, meseCalcolo, ticketCfg]);

  const valoreTicket = meseStats.ticketCount * (Number(ticketCfg.valore) || 8);

  const multeMese = useMemo(() => {
    return richiami
      .filter((r) => sameMonth(new Date(r.data), meseCalcolo) && r.importoMulta)
      .reduce((s, r) => s + (parseFloat(r.importoMulta) || 0), 0);
  }, [richiami, meseCalcolo]);

  const compOrdinaria = meseStats.oreOrdinarie * pagaOraria;
  const compStraord = meseStats.oreStraord * pagaOraria * 1.25;
  const compFerie = meseStats.oreFerie * pagaOraria;
  const compFestivita = meseStats.oreFestivita * pagaOraria;
  const compRol = meseStats.oreRol * pagaOraria;
  const compMalattia = meseStats.oreMalattia * pagaOraria * 0.5;
  const compEdrFisso = Number(fissi.edrFisso) || 0;
  const lordo = compOrdinaria + compStraord + compFerie + compFestivita + compRol + compMalattia + compEdrFisso;

  const aliqContrib = (Number(contribCfg.inps) || 0) + (Number(contribCfg.inpsCigs) || 0) + (Number(contribCfg.fis) || 0);
  const totContributi = (lordo * aliqContrib) / 100 + (Number(fissi.ebilog) || 0);
  const irpefMese = Number(irpefCfg.irpefMensileStimata) || 0;
  const totTasse = irpefMese + (Number(irpefCfg.rataAddRegionale) || 0) + (Number(irpefCfg.rataAddComunale) || 0);
  const totDetrazioni = totTasse + totContributi + multeMese;
  const netto = lordo - totDetrazioni;

  // Confronto col mese precedente
  const meseScorso = prevMonth(meseCalcolo);
  const meseScorsoStats = useMemo(() => {
    const stat = { oreOrdinarie: 0, oreStraord: 0, ticketCount: 0 };
    Object.values(days).forEach((d) => {
      if (!sameMonth(new Date(d.date), meseScorso)) return;
      const ore = Number(d.ore) || 0;
      if (d.type === "lavoro") {
        stat.oreOrdinarie += ore;
        stat.oreStraord += Number(d.oreStraord) || 0;
        if (ore >= (Number(ticketCfg.oreMinime) || 4)) stat.ticketCount += 1;
      }
    });
    return stat;
  }, [days, meseScorso, ticketCfg]);

  // Accumuli ferie/ROL
  const maturatoFerieMese = (Number(rateiCfg.ferieAnnueOre) || 208) / 12;
  const maturatoRolMese = (Number(rateiCfg.rolAnnuoOre) || 88) / 12;

  const disponibilita = useMemo(() => {
    const [y, m] = meseCalcolo.split("-").map(Number);
    const mesiAccumulati = m - 1;
    const ferieMaturatoTotale = mesiAccumulati * maturatoFerieMese;
    const rolMaturatoTotale = mesiAccumulati * maturatoRolMese;

    let ferieGoduto = 0, rolGoduto = 0;
    Object.values(days).forEach((d) => {
      const dt = new Date(d.date);
      if (dt.getFullYear() === y && (dt.getMonth() + 1) <= m) {
        if (d.type === "ferie") ferieGoduto += Number(d.ore) || 8;
        if (d.type === "rol") rolGoduto += Number(d.ore) || 8;
      }
    });

    return {
      ferieDisponibili: (Number(saldi.ferieResidueOre) || 0) + ferieMaturatoTotale - ferieGoduto,
      rolDisponibili: (Number(saldi.rolResidueOre) || 0) + rolMaturatoTotale - rolGoduto,
      ferieMaturatoTotale, rolMaturatoTotale, ferieGoduto, rolGoduto,
    };
  }, [days, meseCalcolo, saldi, maturatoFerieMese, maturatoRolMese]);

  const segments = useMemo(() => {
    const palette = dark
      ? { netto: "#7aa8c4", tasse: "#d18a7a", contributi: "#7ec39c", multe: "#b48aa8" }
      : { netto: "#1e4e6e", tasse: "#a8453a", contributi: "#3a7a5e", multe: "#7a3a6e" };
    return [
      { id: "netto", label: "Netto", value: Math.max(0, netto), color: palette.netto },
      { id: "tasse", label: "Tasse", value: totTasse, color: palette.tasse },
      { id: "contributi", label: "Contributi", value: totContributi, color: palette.contributi },
      { id: "multe", label: "Multe", value: multeMese, color: palette.multe },
    ];
  }, [netto, totTasse, totContributi, multeMese, dark]);

  // Reset
  const resetDefaults = () => {
    if (!confirm("Reimpostare tutti i valori di default GEA?")) return;
    setContratto(DEFAULTS.contratto);
    setVoci(DEFAULTS.voci);
    setScattiCfg(DEFAULTS.scatti);
    setFissi(DEFAULTS.fissi);
    setContribCfg(DEFAULTS.contributi);
    setIrpefCfg(DEFAULTS.irpef);
    setTicketCfg(DEFAULTS.ticket);
    setRateiCfg(DEFAULTS.ratei);
    setSaldi(DEFAULTS.saldiIniziali);
  };

  // Backup / Restore
  const exportProfile = () => {
    const payload = {
      version: 5, exportedAt: new Date().toISOString(),
      profileName, contratto, voci, scattiCfg, fissi, contribCfg, irpefCfg, ticketCfg,
      rateiCfg, saldi, pattern, days, richiami, cedoliniReali,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `conto-aperto-${ymd(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importProfile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const p = JSON.parse(ev.target.result);
        if (!confirm("Importare il profilo? I dati attuali verranno sovrascritti.")) return;
        if (p.profileName) setProfileName(p.profileName);
        if (p.contratto) setContratto({ ...DEFAULTS.contratto, ...p.contratto });
        if (p.voci) setVoci({ ...DEFAULTS.voci, ...p.voci });
        if (p.scattiCfg) setScattiCfg({ ...DEFAULTS.scatti, ...p.scattiCfg });
        if (p.fissi) setFissi({ ...DEFAULTS.fissi, ...p.fissi });
        if (p.contribCfg) setContribCfg({ ...DEFAULTS.contributi, ...p.contribCfg });
        if (p.irpefCfg) setIrpefCfg({ ...DEFAULTS.irpef, ...p.irpefCfg });
        if (p.ticketCfg) setTicketCfg({ ...DEFAULTS.ticket, ...p.ticketCfg });
        if (p.rateiCfg) setRateiCfg({ ...DEFAULTS.ratei, ...p.rateiCfg });
        if (p.saldi) setSaldi({ ...DEFAULTS.saldiIniziali, ...p.saldi });
        if (p.pattern) setPattern({ ...DEFAULTS.turniPattern, ...p.pattern });
        if (p.days) setDays(p.days);
        if (p.richiami) setRichiami(p.richiami);
        if (p.cedoliniReali) setCedoliniReali(p.cedoliniReali);
      } catch (err) {
        alert("File non valido.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  // Riempi mese standard (lun-ven con turno dal pattern)
  const riempiMeseStandard = () => {
    if (!confirm("Riempire il mese con il turno standard (lun-ven)? I giorni esistenti non verranno toccati.")) return;
    const [y, m] = meseCalcolo.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    const newDays = { ...days };
    for (let d = 1; d <= last; d++) {
      const dt = new Date(y, m - 1, d);
      const date = ymd(dt);
      const dayOfWeek = (dt.getDay() + 6) % 7;
      if (dayOfWeek >= 5) continue; // skip weekend
      if (newDays[date]) continue;
      const turno = turnoPerData(date, pattern);
      newDays[date] = { id: uid(), date, type: "lavoro", turno, ore: 8, oreStraord: 0 };
    }
    setDays(newDays);
  };

  const cambiaMese = (delta) => {
    const [y, m] = meseCalcolo.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMeseCalcolo(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };

  const updateDay = (date, payload) => {
    setDays((prev) => {
      if (!payload) {
        const c = { ...prev }; delete c[date]; return c;
      }
      return { ...prev, [date]: { id: prev[date]?.id || uid(), date, ...payload } };
    });
  };

  // Click sul giorno: brush mode oppure modale
  const onClickDay = (date) => {
    if (brushMode === "eraser") {
      updateDay(date, null);
      return;
    }
    if (brushMode) {
      updateDay(date, { type: brushMode.type, ore: brushMode.ore, note: "" });
      return;
    }
    const existing = days[date];
    if (existing) {
      setEditDay({ date, ...existing });
    } else {
      const turnoSuggerito = turnoPerData(date, pattern);
      setEditDay({ date, type: "lavoro", turno: turnoSuggerito, ore: 8, oreStraord: 0 });
    }
  };

  // Theme — palette professionale
  const T = dark
    ? {
        bg: "#0d1117", bg2: "#161b22", ink: "#e8eaed", ink2: "#8b9199",
        line: "#21262d", lineSoft: "#1a1f26",
        accent: "#7aa8c4", accentDeep: "#1e4e6e",
        positive: "#7ec39c", negative: "#d18a7a", warning: "#d6a76a",
        cardBg: "#161b22", chip: "#1f242b",
        ringFocus: "#7aa8c4",
      }
    : {
        bg: "#fafafa", bg2: "#ffffff", ink: "#0d1117", ink2: "#6b7280",
        line: "#e5e7eb", lineSoft: "#f3f4f6",
        accent: "#1e4e6e", accentDeep: "#0d3247",
        positive: "#3a7a5e", negative: "#a8453a", warning: "#a87422",
        cardBg: "#ffffff", chip: "#f3f4f6",
        ringFocus: "#1e4e6e",
      };

  const tabs = [
    { id: "calendario", label: "Calendario", icon: CalIcon },
    { id: "accumuli", label: "Ferie & ROL", icon: Plane },
    { id: "confronto", label: "Confronto", icon: GitCompareArrows },
    { id: "proiezioni", label: "Proiezioni", icon: LineChart },
  ];

  return (
    <div style={{
      background: T.bg, color: T.ink, minHeight: "100vh",
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
    }} className="transition-colors duration-300">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Newsreader:opsz,wght@6..72,400;6..72,500;6..72,600&family=JetBrains+Mono:wght@400;500;600&display=swap');
        .font-display { font-family: 'Newsreader', Georgia, serif; font-optical-sizing: auto; }
        .font-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
        .fade-in { animation: fadeUp 320ms ease both; }
        .stagger-1 { animation-delay: 40ms; } .stagger-2 { animation-delay: 80ms; }
        .stagger-3 { animation-delay: 120ms; } .stagger-4 { animation-delay: 160ms; }
        .day-cell { transition: all 140ms ease; cursor: pointer; }
        .day-cell:hover { transform: scale(1.02); z-index: 5; }
        .day-cell:active { transform: scale(0.98); }
        button:focus-visible, input:focus-visible, select:focus-visible {
          outline: 2px solid ${T.ringFocus};
          outline-offset: 2px;
        }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        input[type=number] { -moz-appearance: textfield; }
        .scrollbar-thin::-webkit-scrollbar { height: 6px; width: 6px; }
        .scrollbar-thin::-webkit-scrollbar-thumb { background: ${T.line}; border-radius: 3px; }
      `}</style>

      <div className="min-h-screen">
        {/* HEADER */}
        <header className="sticky top-0 z-40 backdrop-blur-md"
          style={{
            background: dark ? "rgba(13,17,23,0.85)" : "rgba(250,250,250,0.85)",
            borderBottom: `1px solid ${T.line}`,
          }}>
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-md flex items-center justify-center text-sm font-semibold shrink-0"
                style={{ background: T.accent, color: dark ? "#0d1117" : "#ffffff" }}>C</div>
              <div className="leading-tight min-w-0">
                <div className="text-sm font-semibold tracking-tight truncate" style={{ color: T.ink }}>
                  Conto Aperto
                </div>
                <div className="text-[10px] uppercase tracking-[0.06em] font-medium" style={{ color: T.ink2 }}>
                  GEA · Liv. {contratto.livello}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Autosave indicator */}
              <div className="hidden sm:flex items-center gap-1.5 text-[11px] mr-2"
                style={{ color: T.ink2 }}>
                {autosaveStatus === "saving" && <><div className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: T.warning }} /> Salvataggio…</>}
                {autosaveStatus === "saved" && <><Check size={11} style={{ color: T.positive }} /> Salvato</>}
                {!autosaveStatus && savedAt && <span>Auto-salvato</span>}
              </div>

              <input ref={fileInputRef} type="file" accept=".json" onChange={importProfile} className="hidden" />

              <IconButton T={T} dark={dark} icon={Upload}
                onClick={() => fileInputRef.current?.click()} title="Importa profilo" />
              <IconButton T={T} dark={dark} icon={Download}
                onClick={exportProfile} title="Esporta profilo" />
              <IconButton T={T} dark={dark} icon={FileWarning}
                onClick={() => setShowRichiamiPanel((s) => !s)}
                active={showRichiamiPanel}
                badge={richiami.length > 0 ? richiami.length : null}
                badgeColor={T.negative}
                title="Registro richiami" />
              <IconButton T={T} dark={dark} icon={Settings2}
                onClick={() => setShowSettings((s) => !s)}
                active={showSettings}
                title="Impostazioni" />
              <IconButton T={T} dark={dark} icon={dark ? Sun : Moon}
                onClick={() => setDark((d) => !d)}
                title="Tema" />
            </div>
          </div>

          {/* Tabs */}
          <div className="max-w-6xl mx-auto px-4 sm:px-6 overflow-x-auto scrollbar-thin">
            <div className="flex gap-0 min-w-max">
              {tabs.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button key={t.id} onClick={() => setActiveTab(t.id)}
                    className="px-4 py-2.5 text-sm flex items-center gap-2 whitespace-nowrap transition-colors relative"
                    style={{
                      color: active ? T.accent : T.ink2,
                      fontWeight: active ? 600 : 500,
                    }}>
                    <t.icon size={14} strokeWidth={2} />{t.label}
                    {active && (
                      <div className="absolute bottom-0 left-2 right-2 h-0.5"
                        style={{ background: T.accent }} />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {/* Page header */}
          <section className="mb-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.08em] font-medium mb-1" style={{ color: T.ink2 }}>
                {profileName}
              </div>
              <h1 className="font-display text-3xl sm:text-4xl tracking-tight leading-tight"
                style={{ color: T.ink, fontWeight: 500 }}>
                {activeTab === "calendario" && "Foglio presenze"}
                {activeTab === "accumuli" && "Ferie e permessi"}
                {activeTab === "confronto" && "Verifica cedolino"}
                {activeTab === "proiezioni" && "Proiezioni a lungo termine"}
              </h1>
              <p className="text-sm mt-1.5 max-w-xl" style={{ color: T.ink2 }}>
                {activeTab === "calendario" && "Registra giornate, turni e assenze. Calcolo automatico di lordo, netto e ticket."}
                {activeTab === "accumuli" && "Saldi maturati, godenti e disponibili in tempo reale."}
                {activeTab === "confronto" && "Confronta i totali calcolati con la busta paga ricevuta."}
                {activeTab === "proiezioni" && "Stime di TFR, stipendi e accumuli per i prossimi anni."}
              </p>
            </div>

            {/* Mese navigator */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button onClick={() => cambiaMese(-1)}
                className="w-9 h-9 rounded-md flex items-center justify-center transition-colors hover:opacity-80"
                style={{ border: `1px solid ${T.line}`, color: T.ink, background: T.cardBg }}>
                <ChevronLeft size={15} />
              </button>
              <div className="px-3 py-2 rounded-md text-sm capitalize tabular-nums font-medium"
                style={{ background: T.cardBg, border: `1px solid ${T.line}`, minWidth: 160, textAlign: "center", color: T.ink }}>
                {new Date(meseCalcolo + "-01").toLocaleDateString("it-IT", { month: "long", year: "numeric" })}
              </div>
              <button onClick={() => cambiaMese(1)}
                className="w-9 h-9 rounded-md flex items-center justify-center transition-colors hover:opacity-80"
                style={{ border: `1px solid ${T.line}`, color: T.ink, background: T.cardBg }}>
                <ChevronRight size={15} />
              </button>
            </div>
          </section>

          {/* RICHIAMI / SETTINGS */}
          {showRichiamiPanel && (
            <RichiamiPanel richiami={richiami} setRichiami={setRichiami}
              dark={dark} T={T} meseCalcolo={meseCalcolo} />
          )}

          {showSettings && (
            <SettingsPanel
              profileName={profileName} setProfileName={setProfileName}
              contratto={contratto} setContratto={setContratto}
              voci={voci} setVoci={setVoci}
              scattiCfg={scattiCfg} setScattiCfg={setScattiCfg}
              fissi={fissi} setFissi={setFissi}
              contribCfg={contribCfg} setContribCfg={setContribCfg}
              irpefCfg={irpefCfg} setIrpefCfg={setIrpefCfg}
              ticketCfg={ticketCfg} setTicketCfg={setTicketCfg}
              rateiCfg={rateiCfg} setRateiCfg={setRateiCfg}
              saldi={saldi} setSaldi={setSaldi}
              pattern={pattern} setPattern={setPattern}
              numScatti={numScatti} valoreScatti={valoreScatti}
              resetDefaults={resetDefaults}
              dark={dark} T={T}
            />
          )}

          {/* TAB CONTENT */}
          {activeTab === "calendario" && (
            <CalendarioTab
              meseCalcolo={meseCalcolo} days={days} onClickDay={onClickDay}
              T={T} dark={dark} ticketCfg={ticketCfg} pattern={pattern}
              meseStats={meseStats} meseScorsoStats={meseScorsoStats}
              pagaOraria={pagaOraria} numScatti={numScatti}
              scattiCfg={scattiCfg} multeMese={multeMese} richiami={richiami}
              valoreTicket={valoreTicket} segments={segments} netto={netto}
              lordo={lordo} totContributi={totContributi} totTasse={totTasse}
              brushMode={brushMode} setBrushMode={setBrushMode}
              riempiMeseStandard={riempiMeseStandard}
            />
          )}

          {activeTab === "accumuli" && (
            <AccumuliTab T={T} dark={dark} disponibilita={disponibilita}
              maturatoFerieMese={maturatoFerieMese} maturatoRolMese={maturatoRolMese}
              meseStats={meseStats} saldi={saldi} setSaldi={setSaldi}
              rateiCfg={rateiCfg} pagaOraria={pagaOraria} meseCalcolo={meseCalcolo} />
          )}

          {activeTab === "confronto" && (
            <ConfrontoTab T={T} dark={dark} meseCalcolo={meseCalcolo}
              cedoliniReali={cedoliniReali} setCedoliniReali={setCedoliniReali}
              lordoStimato={lordo} nettoStimato={netto} ticketStimato={valoreTicket}
              ticketCount={meseStats.ticketCount} />
          )}

          {activeTab === "proiezioni" && (
            <ProiezioniTab T={T} dark={dark} contratto={contratto} voci={voci}
              scattiCfg={scattiCfg} fissi={fissi} contribCfg={contribCfg}
              irpefCfg={irpefCfg} rateiCfg={rateiCfg} saldi={saldi}
              pagaOrariaCorrente={pagaOraria} />
          )}

          <footer className="mt-12 pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-[11px]"
            style={{ borderTop: `1px solid ${T.line}`, color: T.ink2 }}>
            <span className="font-medium">Conto Aperto · prospetto personale</span>
            <span>Calcoli indicativi · non sostituiscono la busta paga ufficiale</span>
          </footer>
        </main>
      </div>

      {editDay && (
        <DayEditModal day={editDay}
          onClose={() => setEditDay(null)}
          onSave={(payload) => { updateDay(editDay.date, payload); setEditDay(null); }}
          onDelete={() => { updateDay(editDay.date, null); setEditDay(null); }}
          ticketCfg={ticketCfg}
          dark={dark} T={T}
          existing={!!days[editDay.date]} />
      )}
    </div>
  );
}

// ============================================================
// ICON BUTTON
// ============================================================
function IconButton({ T, dark, icon: Icon, onClick, active, badge, badgeColor, title }) {
  return (
    <button onClick={onClick} title={title} aria-label={title}
      className="relative w-9 h-9 rounded-md flex items-center justify-center transition-all hover:opacity-80"
      style={{
        background: active ? T.accent : "transparent",
        color: active ? (dark ? "#0d1117" : "#ffffff") : T.ink,
        border: `1px solid ${active ? T.accent : T.line}`,
      }}>
      <Icon size={14} strokeWidth={2} />
      {badge != null && (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-semibold flex items-center justify-center"
          style={{ background: badgeColor || T.negative, color: "#ffffff" }}>
          {badge}
        </span>
      )}
    </button>
  );
}

// ============================================================
// TAB: CALENDARIO
// ============================================================
function CalendarioTab({
  meseCalcolo, days, onClickDay, T, dark, ticketCfg, pattern,
  meseStats, meseScorsoStats, pagaOraria, numScatti, scattiCfg,
  multeMese, richiami, valoreTicket, segments, netto, lordo,
  totContributi, totTasse, brushMode, setBrushMode, riempiMeseStandard,
}) {
  const oreTotali = meseStats.oreOrdinarie + meseStats.oreStraord;
  const oreTotaliPrec = meseScorsoStats.oreOrdinarie + meseScorsoStats.oreStraord;
  const diffOre = oreTotali - oreTotaliPrec;

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KPI T={T} label="Ore lavorate" value={`${oreTotali.toFixed(1)}h`}
          delta={oreTotaliPrec > 0 ? diffOre : null}
          deltaUnit="h"
          sublabel={meseStats.oreStraord > 0 ? `${meseStats.oreOrdinarie}h + ${meseStats.oreStraord}h str.` : "ordinarie"} />
        <KPI T={T} label="Ticket pasto" value={fmtEUR(valoreTicket)}
          sublabel={`${meseStats.ticketCount} buoni · ${ticketCfg.valore}€/cad.`} accent={T.positive} />
        <KPI T={T} label="Paga oraria" value={`${pagaOraria.toFixed(2).replace(".", ",")} €`}
          sublabel={`${numScatti}/${scattiCfg.massimo} scatti maturati`} />
        <KPI T={T} label="Multe del mese"
          value={multeMese > 0 ? fmtEUR(multeMese) : "—"}
          sublabel={`${richiami.filter((r) => sameMonth(new Date(r.data), meseCalcolo)).length} richiami`}
          accent={multeMese > 0 ? T.negative : T.ink2} />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Calendario + brush */}
        <div className="lg:col-span-3 space-y-4">
          {/* Brush toolbar */}
          <BrushToolbar T={T} dark={dark}
            brushMode={brushMode} setBrushMode={setBrushMode}
            riempiMeseStandard={riempiMeseStandard} />

          {/* Calendario */}
          <CalendarView meseCalcolo={meseCalcolo} days={days} onClickDay={onClickDay}
            T={T} dark={dark} ticketCfg={ticketCfg} pattern={pattern}
            brushMode={brushMode} />

          {/* Riepilogo per tipo */}
          <Card T={T} dark={dark}>
            <CardHeader T={T} title="Riepilogo del mese"
              subtitle={`Distribuzione per tipologia di giornata · ${meseCalcolo}`} />
            <div className="p-5 grid grid-cols-2 sm:grid-cols-3 gap-2">
              {Object.entries(DAY_TYPES).map(([key, cfg]) => {
                const count = meseStats.perTipo[key] || 0;
                const color = cfg.color[dark ? "d" : "l"];
                return (
                  <div key={key} className="rounded-md p-3"
                    style={{ background: T.lineSoft, border: `1px solid ${T.line}` }}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="w-2 h-2 rounded-sm" style={{ background: color }} />
                      <span className="text-[10px] uppercase tracking-[0.06em] font-medium" style={{ color: T.ink2 }}>{cfg.label}</span>
                    </div>
                    <div className="text-xl font-medium tabular-nums" style={{ color: T.ink }}>
                      {count}
                      <span className="text-xs font-normal ml-1" style={{ color: T.ink2 }}>
                        {count === 1 ? "giorno" : "giorni"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        {/* Sidebar — risultato */}
        <aside className="lg:col-span-2">
          <div className="lg:sticky lg:top-32 space-y-4">
            <Card T={T} dark={dark}>
              <CardHeader T={T} title="Composizione retribuzione"
                subtitle="Lordo a netto, voce per voce" />
              <div className="p-5">
                <div className="flex justify-center mb-4">
                  <Donut segments={segments} dark={dark} centerLabel="Netto" centerValue={fmtEUR(netto)} />
                </div>
                <ul className="space-y-2">
                  {segments.map((s) => {
                    const p = lordo > 0 ? (s.value / lordo) * 100 : 0;
                    return (
                      <li key={s.id} className="flex items-center justify-between text-sm">
                        <span className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-sm" style={{ background: s.color }} />
                          <span style={{ color: T.ink }}>{s.label}</span>
                        </span>
                        <span className="flex items-baseline gap-2.5 tabular-nums">
                          <span className="text-xs" style={{ color: T.ink2 }}>{fmtPct(p)}</span>
                          <span style={{ color: T.ink, minWidth: 80, textAlign: "right" }}>{fmtEUR(s.value)}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </Card>

            <Card T={T} dark={dark}>
              <div className="px-5 pt-5 pb-3">
                <div className="text-[10px] uppercase tracking-[0.06em] font-medium" style={{ color: T.ink2 }}>
                  Stipendio lordo
                </div>
                <div className="text-2xl font-medium tabular-nums" style={{ color: T.ink }}>{fmtEUR(lordo)}</div>
              </div>
              <div className="px-5 py-2 flex items-baseline justify-between text-sm tabular-nums"
                style={{ borderTop: `1px solid ${T.line}` }}>
                <span style={{ color: T.ink2 }}>Contributi</span>
                <span style={{ color: T.negative }}>−{fmtEUR(totContributi)}</span>
              </div>
              <div className="px-5 py-2 flex items-baseline justify-between text-sm tabular-nums"
                style={{ borderTop: `1px solid ${T.line}` }}>
                <span style={{ color: T.ink2 }}>Tasse</span>
                <span style={{ color: T.negative }}>−{fmtEUR(totTasse)}</span>
              </div>
              {multeMese > 0 && (
                <div className="px-5 py-2 flex items-baseline justify-between text-sm tabular-nums"
                  style={{ borderTop: `1px solid ${T.line}` }}>
                  <span style={{ color: T.ink2 }}>Multe</span>
                  <span style={{ color: T.negative }}>−{fmtEUR(multeMese)}</span>
                </div>
              )}
              <div className="px-5 py-4 flex items-baseline justify-between"
                style={{ background: T.accent, color: dark ? "#0d1117" : "#ffffff" }}>
                <div>
                  <div className="text-[10px] uppercase tracking-[0.06em] font-medium opacity-80">Stipendio netto</div>
                  <div className="text-2xl font-medium tabular-nums">{fmtEUR(netto)}</div>
                </div>
              </div>
              <div className="px-5 py-2.5 flex items-baseline justify-between text-sm tabular-nums"
                style={{ borderTop: `1px solid ${T.line}` }}>
                <span style={{ color: T.ink2 }} className="flex items-center gap-2">
                  <Coffee size={13} /> Ticket pasto
                </span>
                <span style={{ color: T.positive }}>+{fmtEUR(valoreTicket)}</span>
              </div>
              <div className="px-5 py-3 flex items-baseline justify-between text-sm font-semibold tabular-nums"
                style={{ borderTop: `1px solid ${T.line}`, background: T.lineSoft, color: T.ink }}>
                <span>Totale in tasca</span>
                <span>{fmtEUR(netto + valoreTicket)}</span>
              </div>
            </Card>
          </div>
        </aside>
      </div>
    </div>
  );
}

// ============================================================
// BRUSH TOOLBAR
// ============================================================
function BrushToolbar({ T, dark, brushMode, setBrushMode, riempiMeseStandard }) {
  const [showAll, setShowAll] = useState(false);
  const visiblePresets = showAll ? BRUSH_PRESETS : BRUSH_PRESETS.slice(0, 4);

  const isActive = (preset) => brushMode && brushMode.id === preset.id;

  return (
    <Card T={T} dark={dark}>
      <div className="px-4 py-3 flex items-start justify-between gap-3"
        style={{ borderBottom: `1px solid ${T.line}` }}>
        <div className="flex items-center gap-2">
          <Brush size={14} style={{ color: T.accent }} />
          <span className="text-sm font-semibold" style={{ color: T.ink }}>Modifica rapida</span>
          {brushMode && (
            <span className="text-[11px] px-2 py-0.5 rounded-full font-medium"
              style={{
                background: brushMode === "eraser" ? T.negative + "22" : T.accent + "22",
                color: brushMode === "eraser" ? T.negative : T.accent,
              }}>
              {brushMode === "eraser" ? "Modalità: gomma" : `${brushMode.label} ${brushMode.ore}h`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={riempiMeseStandard}
            className="text-[11px] px-2.5 py-1.5 rounded-md flex items-center gap-1.5 font-medium transition-colors hover:opacity-80"
            style={{ color: T.ink, background: T.chip, border: `1px solid ${T.line}` }}>
            <Zap size={11} /> Riempi mese
          </button>
        </div>
      </div>

      <div className="p-3">
        <p className="text-[11px] mb-3 px-1" style={{ color: T.ink2 }}>
          {brushMode
            ? "Tocca i giorni nel calendario per applicare. Ritocca per disattivare."
            : "Seleziona un'azione e poi tocca i giorni del calendario."}
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {visiblePresets.map((preset) => {
            const active = isActive(preset);
            const cfg = DAY_TYPES[preset.type];
            const color = cfg.color[dark ? "d" : "l"];
            return (
              <button key={preset.id}
                onClick={() => setBrushMode(active ? null : preset)}
                className="text-left p-2.5 rounded-md transition-all"
                style={{
                  background: active ? color : T.lineSoft,
                  color: active ? "#ffffff" : T.ink,
                  border: `1px solid ${active ? color : T.line}`,
                }}>
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="w-1.5 h-1.5 rounded-full"
                    style={{ background: active ? "#ffffff" : color, opacity: active ? 0.9 : 1 }} />
                  <span className="text-[10px] uppercase tracking-[0.06em] font-semibold opacity-90">
                    {preset.label}
                  </span>
                </div>
                <div className="text-sm font-medium tabular-nums">{preset.ore}h</div>
                <div className="text-[10px] mt-0.5 opacity-70 line-clamp-1">{preset.subtitle}</div>
              </button>
            );
          })}

          {!showAll && BRUSH_PRESETS.length > 4 && (
            <button onClick={() => setShowAll(true)}
              className="text-left p-2.5 rounded-md transition-all flex items-center justify-center gap-1.5 text-[11px] font-medium"
              style={{ background: T.lineSoft, color: T.ink2, border: `1px dashed ${T.line}` }}>
              <MoreVertical size={12} /> +{BRUSH_PRESETS.length - 4} altri
            </button>
          )}

          {/* Eraser */}
          <button onClick={() => setBrushMode(brushMode === "eraser" ? null : "eraser")}
            className="text-left p-2.5 rounded-md transition-all"
            style={{
              background: brushMode === "eraser" ? T.negative : T.lineSoft,
              color: brushMode === "eraser" ? "#ffffff" : T.ink2,
              border: `1px solid ${brushMode === "eraser" ? T.negative : T.line}`,
            }}>
            <div className="flex items-center gap-1.5 mb-1">
              <Eraser size={11} />
              <span className="text-[10px] uppercase tracking-[0.06em] font-semibold">Gomma</span>
            </div>
            <div className="text-[10px] mt-0.5 opacity-80">Rimuove la giornata</div>
          </button>
        </div>
      </div>
    </Card>
  );
}

// ============================================================
// CALENDARIO
// ============================================================
function CalendarView({ meseCalcolo, days, onClickDay, T, dark, ticketCfg, pattern, brushMode }) {
  const [y, m] = meseCalcolo.split("-").map(Number);
  const firstDay = new Date(y, m - 1, 1);
  const lastDay = new Date(y, m, 0);
  const startWeekday = (firstDay.getDay() + 6) % 7;
  const totDays = lastDay.getDate();

  const cells = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let d = 1; d <= totDays; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const today = new Date();
  const isToday = (d) =>
    d && today.getFullYear() === y && today.getMonth() === m - 1 && today.getDate() === d;

  return (
    <Card T={T} dark={dark} style={{ cursor: brushMode ? "crosshair" : "default" }}>
      <CardHeader T={T} title="Calendario presenze"
        subtitle={brushMode ? "Modifica rapida attiva — tocca i giorni" : "Tocca un giorno per modificarlo nel dettaglio"} />

      <div className="p-3 sm:p-4">
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
          {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((w, i) => (
            <div key={w} className="text-center text-[10px] uppercase tracking-[0.08em] font-semibold py-1.5"
              style={{ color: i >= 5 ? T.ink2 : T.ink2 }}>{w}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {cells.map((d, i) => {
            if (d === null) return <div key={i} />;
            const date = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
            const data = days[date];
            const isWeekend = (i % 7) >= 5;
            const turnoSuggerito = !data && !isWeekend ? turnoPerData(date, pattern) : null;
            return (
              <DayCell key={date} day={d} data={data}
                onClick={() => onClickDay(date)}
                isWeekend={isWeekend} isToday={isToday(d)}
                ticketCfg={ticketCfg} T={T} dark={dark}
                turnoSuggerito={turnoSuggerito} />
            );
          })}
        </div>

        {/* Legend */}
        <div className="mt-4 pt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-[10px]"
          style={{ borderTop: `1px solid ${T.line}`, color: T.ink2 }}>
          {Object.entries(DAY_TYPES).map(([key, cfg]) => (
            <span key={key} className="flex items-center gap-1.5 font-medium">
              <span className="w-1.5 h-1.5 rounded-sm" style={{ background: cfg.color[dark ? "d" : "l"] }} />
              {cfg.label}
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

function DayCell({ day, data, onClick, isWeekend, isToday, ticketCfg, T, dark, turnoSuggerito }) {
  const tipo = data?.type || (isWeekend ? "riposo" : null);
  const cfg = tipo ? DAY_TYPES[tipo] : null;
  const color = cfg ? cfg.color[dark ? "d" : "l"] : null;
  const hasTicket = data?.type === "lavoro" && (Number(data?.ore) || 0) >= (Number(ticketCfg.oreMinime) || 4);

  const bgColor = tipo
    ? (dark ? color + "1f" : color + "12")
    : T.bg2;
  const borderColor = isToday
    ? T.accent
    : (tipo ? color + "55" : T.line);

  return (
    <button onClick={onClick}
      className="day-cell relative aspect-square rounded-md p-1.5 sm:p-2 text-left flex flex-col"
      style={{
        background: bgColor,
        border: `${isToday ? 2 : 1}px solid ${borderColor}`,
        color: T.ink,
      }}>
      <div className="flex items-start justify-between">
        <span className="text-xs sm:text-sm tabular-nums font-semibold"
          style={{ color: tipo ? color : T.ink, fontWeight: isToday ? 700 : 600 }}>{day}</span>
        {hasTicket && (
          <Coffee size={9} style={{ color: T.positive, opacity: 0.85 }} />
        )}
      </div>

      {data?.type === "lavoro" && data.turno && (
        <div className="mt-auto">
          <div className="flex items-center gap-1">
            <span className="text-[9px] font-semibold opacity-70" style={{ color }}>
              {TURNI[data.turno]?.short}
            </span>
            <span className="text-[10px] sm:text-xs tabular-nums font-semibold" style={{ color }}>
              {data.ore || 0}h
            </span>
            {data.oreStraord > 0 && (
              <span className="text-[9px] opacity-70" style={{ color }}>+{data.oreStraord}</span>
            )}
          </div>
        </div>
      )}

      {data?.type && data.type !== "lavoro" && (
        <div className="mt-auto">
          <div className="text-[9px] sm:text-[10px] uppercase font-semibold tracking-tight" style={{ color }}>
            {DAY_TYPES[data.type].short}
          </div>
          {data.ore && data.ore !== 8 && (
            <div className="text-[9px] sm:text-[10px] tabular-nums" style={{ color, opacity: 0.7 }}>
              {data.ore}h
            </div>
          )}
        </div>
      )}

      {!data && turnoSuggerito && (
        <div className="mt-auto text-[9px] sm:text-[10px] opacity-30 font-semibold tracking-tight"
          style={{ color: T.ink }}>
          {TURNI[turnoSuggerito].short}
        </div>
      )}
    </button>
  );
}

// ============================================================
// MODAL: edit giornata
// ============================================================
function DayEditModal({ day, onClose, onSave, onDelete, ticketCfg, dark, T, existing }) {
  const [type, setType] = useState(day?.type || "lavoro");
  const [turno, setTurno] = useState(day?.turno || "mattino");
  const [ore, setOre] = useState(String(day?.ore ?? 8));
  const [oreStraord, setOreStraord] = useState(String(day?.oreStraord ?? 0));
  const [note, setNote] = useState(day?.note || "");

  const dataLabel = new Date(day.date).toLocaleDateString("it-IT", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });

  const oreNum = Number(ore) || 0;
  const ticket = type === "lavoro" && oreNum >= (Number(ticketCfg.oreMinime) || 4);

  const submit = () => {
    if (type === "lavoro") {
      onSave({ type, turno, ore: oreNum, oreStraord: Number(oreStraord) || 0, note });
    } else {
      onSave({ type, ore: oreNum || 8, note });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 fade-in"
      style={{ background: "rgba(13,17,23,0.6)", backdropFilter: "blur(4px)" }}
      onClick={onClose}>
      <div className="rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto scrollbar-thin"
        style={{ background: T.cardBg, border: `1px solid ${T.line}` }}
        onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-4 flex items-start justify-between gap-3"
          style={{ borderBottom: `1px solid ${T.line}` }}>
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>Giornata</div>
            <h3 className="text-lg font-semibold capitalize" style={{ color: T.ink }}>{dataLabel}</h3>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-md flex items-center justify-center transition-opacity hover:opacity-70"
            style={{ border: `1px solid ${T.line}`, color: T.ink, flexShrink: 0 }}>
            <X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <Field label="Tipo giornata">
            <div className="grid grid-cols-3 gap-1.5">
              {Object.entries(DAY_TYPES).map(([key, cfg]) => {
                const color = cfg.color[dark ? "d" : "l"];
                const active = type === key;
                return (
                  <button key={key} onClick={() => setType(key)}
                    className="py-2 px-2 rounded-md text-xs font-semibold transition-all"
                    style={{
                      background: active ? color : T.lineSoft,
                      color: active ? "#ffffff" : T.ink,
                      border: `1px solid ${active ? color : T.line}`,
                    }}>
                    {cfg.label}
                  </button>
                );
              })}
            </div>
          </Field>

          {type === "lavoro" && (
            <>
              <Field label="Turno">
                <div className="grid grid-cols-3 gap-1.5">
                  {Object.entries(TURNI).map(([key, cfg]) => {
                    const active = turno === key;
                    return (
                      <button key={key} onClick={() => setTurno(key)}
                        className="py-2 px-2 rounded-md text-xs font-semibold transition-all"
                        style={{
                          background: active ? T.accent : T.lineSoft,
                          color: active ? (dark ? "#0d1117" : "#ffffff") : T.ink,
                          border: `1px solid ${active ? T.accent : T.line}`,
                        }}>
                        {cfg.label}
                      </button>
                    );
                  })}
                </div>
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Ore lavorate">
                  <NumberInput value={ore} onChange={setOre} suffix="h" step="0.5" dark={dark} />
                </Field>
                <Field label="Ore straordinario">
                  <NumberInput value={oreStraord} onChange={setOreStraord} suffix="h" step="0.5" dark={dark} />
                </Field>
              </div>

              <div className="px-3 py-2 rounded-md text-xs flex items-center gap-2"
                style={{
                  background: ticket ? T.positive + "15" : T.lineSoft,
                  border: `1px solid ${ticket ? T.positive + "55" : T.line}`,
                  color: ticket ? T.positive : T.ink2,
                }}>
                <Coffee size={12} />
                {ticket ? `Ticket maturato · +${ticketCfg.valore} €` : `Servono almeno ${ticketCfg.oreMinime}h per il ticket`}
              </div>
            </>
          )}

          {type !== "lavoro" && type !== "riposo" && (
            <Field label="Ore" hint="default 8">
              <NumberInput value={ore} onChange={setOre} suffix="h" step="0.5" dark={dark} />
            </Field>
          )}

          <Field label="Note">
            <TextInput value={note} onChange={setNote} placeholder="es. cambio turno, copertura collega…" dark={dark} />
          </Field>
        </div>

        <div className="px-5 py-4 flex items-center justify-between gap-2"
          style={{ borderTop: `1px solid ${T.line}`, background: T.lineSoft }}>
          {existing ? (
            <button onClick={onDelete}
              className="px-3 py-2 rounded-md text-xs flex items-center gap-1.5 font-medium transition-opacity hover:opacity-80"
              style={{ color: T.negative, border: `1px solid ${T.negative}55`, background: "transparent" }}>
              <Trash2 size={12} /> Rimuovi
            </button>
          ) : <div />}
          <div className="flex gap-2">
            <button onClick={onClose}
              className="px-4 py-2 rounded-md text-sm font-medium transition-opacity hover:opacity-80"
              style={{ color: T.ink, border: `1px solid ${T.line}`, background: T.cardBg }}>
              Annulla
            </button>
            <button onClick={submit}
              className="px-4 py-2 rounded-md text-sm font-semibold flex items-center gap-1.5 transition-opacity hover:opacity-90"
              style={{ color: dark ? "#0d1117" : "#ffffff", background: T.accent, border: `1px solid ${T.accent}` }}>
              <Check size={13} /> Salva
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// TAB: ACCUMULI
// ============================================================
function AccumuliTab({
  T, dark, disponibilita, maturatoFerieMese, maturatoRolMese,
  meseStats, saldi, setSaldi, rateiCfg, pagaOraria, meseCalcolo,
}) {
  const giorniFerieDisp = disponibilita.ferieDisponibili / 8;
  const giorniRolDisp = disponibilita.rolDisponibili / 8;
  const valoreFerieDisp = disponibilita.ferieDisponibili * pagaOraria;
  const valoreRolDisp = disponibilita.rolDisponibili * pagaOraria;

  const [y, m] = meseCalcolo.split("-").map(Number);
  const dataAccredito = new Date(y, m, 1);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <BalanceCard T={T} dark={dark} icon={Plane}
          title="Ferie"
          accent={T.accent}
          oreDisponibili={disponibilita.ferieDisponibili}
          giorniDisponibili={giorniFerieDisp}
          valoreEur={valoreFerieDisp}
          maturatoTotale={disponibilita.ferieMaturatoTotale}
          maturatoMese={maturatoFerieMese}
          goduto={disponibilita.ferieGoduto}
          saldoIniziale={Number(saldi.ferieResidueOre) || 0}
          rateoAnnuo={rateiCfg.ferieAnnueOre}
          dataAccredito={dataAccredito} />
        <BalanceCard T={T} dark={dark} icon={Clock}
          title="Permessi (ROL)"
          accent={T.warning}
          oreDisponibili={disponibilita.rolDisponibili}
          giorniDisponibili={giorniRolDisp}
          valoreEur={valoreRolDisp}
          maturatoTotale={disponibilita.rolMaturatoTotale}
          maturatoMese={maturatoRolMese}
          goduto={disponibilita.rolGoduto}
          saldoIniziale={Number(saldi.rolResidueOre) || 0}
          rateoAnnuo={rateiCfg.rolAnnuoOre}
          dataAccredito={dataAccredito} />
      </div>

      <Card T={T} dark={dark}>
        <CardHeader T={T} title="Saldi iniziali"
          subtitle="Inserisci qui i residui dall'ultima busta paga (sezione Residui Totali)" />
        <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Ferie residue iniziali" hint="ore">
            <NumberInput value={saldi.ferieResidueOre}
              onChange={(v) => setSaldi({ ...saldi, ferieResidueOre: parseFloat(v) || 0 })}
              suffix="h" step="0.5" dark={dark} />
          </Field>
          <Field label="Permessi residui iniziali" hint="ore">
            <NumberInput value={saldi.rolResidueOre}
              onChange={(v) => setSaldi({ ...saldi, rolResidueOre: parseFloat(v) || 0 })}
              suffix="h" step="0.5" dark={dark} />
          </Field>
          <Field label="TFR accumulato" hint="dal cedolino">
            <MoneyInput value={saldi.tfrAccumulato}
              onChange={(v) => setSaldi({ ...saldi, tfrAccumulato: parseFloat(v) || 0 })} dark={dark} />
          </Field>
        </div>
      </Card>

      <Card T={T} dark={dark}>
        <CardHeader T={T} title="Utilizzato questo mese"
          subtitle="Conteggio automatico dal calendario" />
        <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MiniStat T={T} label="Ferie godute" value={fmtH(meseStats.oreFerie, 1)}
            sub={`${(meseStats.oreFerie / 8).toFixed(1)} giorni`} />
          <MiniStat T={T} label="Permessi" value={fmtH(meseStats.oreRol, 1)}
            sub={`${(meseStats.oreRol / 8).toFixed(1)} giorni`} />
          <MiniStat T={T} label="Malattia" value={fmtH(meseStats.oreMalattia, 1)}
            sub={`${(meseStats.oreMalattia / 8).toFixed(1)} giorni`} />
          <MiniStat T={T} label="Festività" value={fmtH(meseStats.oreFestivita, 1)}
            sub={`${(meseStats.oreFestivita / 8).toFixed(1)} giorni`} />
        </div>
      </Card>
    </div>
  );
}

function BalanceCard({
  T, dark, icon: Icon, title, accent, oreDisponibili, giorniDisponibili,
  valoreEur, maturatoTotale, maturatoMese, goduto, saldoIniziale, rateoAnnuo, dataAccredito,
}) {
  return (
    <Card T={T} dark={dark}>
      <div className="px-5 pt-5 pb-4 flex items-start justify-between"
        style={{ borderBottom: `1px solid ${T.line}` }}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-md flex items-center justify-center"
            style={{ background: accent + "15", color: accent, border: `1px solid ${accent}33` }}>
            <Icon size={16} />
          </div>
          <div>
            <h3 className="text-base font-semibold" style={{ color: T.ink }}>{title}</h3>
            <div className="text-[10px] uppercase tracking-[0.06em] font-medium" style={{ color: T.ink2 }}>
              Disponibili al mese in corso
            </div>
          </div>
        </div>
      </div>

      <div className="p-5">
        <div className="text-center py-3 mb-4">
          <div className="text-4xl sm:text-5xl font-medium tabular-nums" style={{ color: accent }}>
            {oreDisponibili.toFixed(1).replace(".", ",")}
            <span className="text-2xl ml-1">h</span>
          </div>
          <div className="text-sm mt-1.5 tabular-nums" style={{ color: T.ink2 }}>
            ≈ {giorniDisponibili.toFixed(1).replace(".", ",")} giorni · valore {fmtEUR(valoreEur)}
          </div>
        </div>

        <div className="space-y-1.5 text-sm tabular-nums">
          <BreakdownRow T={T} label="Saldo iniziale" value={fmtH(saldoIniziale, 2)} />
          <BreakdownRow T={T} label="Maturato (anno in corso)" value={`+${fmtH(maturatoTotale, 2)}`} positive />
          <BreakdownRow T={T} label="Goduto" value={`−${fmtH(goduto, 2)}`} negative />
        </div>

        <div className="mt-4 px-3 py-2.5 rounded-md text-xs"
          style={{ background: accent + "10", border: `1px solid ${accent}33`, color: accent }}>
          <div className="flex items-start gap-2">
            <ArrowRight size={12} className="mt-0.5 shrink-0" />
            <div>
              <div className="font-semibold tabular-nums">+{fmtH(maturatoMese, 2)} maturate questo mese</div>
              <div className="opacity-80 text-[11px] mt-0.5">
                accreditate il {dataAccredito.toLocaleDateString("it-IT", { day: "numeric", month: "long" })} ·
                {" "}rateo annuo {rateoAnnuo}h
              </div>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

// ============================================================
// TAB: CONFRONTO
// ============================================================
function ConfrontoTab({ T, dark, meseCalcolo, cedoliniReali, setCedoliniReali,
  lordoStimato, nettoStimato, ticketStimato, ticketCount }) {
  const reale = cedoliniReali[meseCalcolo] || {};
  const update = (field, value) =>
    setCedoliniReali({ ...cedoliniReali, [meseCalcolo]: { ...(cedoliniReali[meseCalcolo] || {}), [field]: value } });

  const lordoReale = parseFloat(reale.lordoReale) || 0;
  const nettoReale = parseFloat(reale.nettoReale) || 0;
  const ticketReale = parseFloat(reale.ticketReale) || 0;

  const diffLordo = lordoReale - lordoStimato;
  const diffNetto = nettoReale - nettoStimato;
  const diffTicket = ticketReale - ticketStimato;

  const storico = Object.entries(cedoliniReali)
    .filter(([_, v]) => v.lordoReale || v.nettoReale)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 12);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card T={T} dark={dark}>
          <CardHeader T={T} title="Calcolato dall'app" subtitle="Stima basata sul calendario" />
          <div className="p-5 space-y-3">
            <CompareRow T={T} label="Lordo previsto" value={fmtEUR(lordoStimato)} />
            <CompareRow T={T} label="Netto previsto" value={fmtEUR(nettoStimato)} accent={T.accent} big />
            <CompareRow T={T} label="Ticket previsti"
              value={`${fmtEUR(ticketStimato)} (${ticketCount}×)`} accent={T.positive} />
          </div>
        </Card>

        <Card T={T} dark={dark}>
          <CardHeader T={T} title="Cedolino reale" subtitle="Dati dalla busta paga effettiva" />
          <div className="p-5 space-y-3">
            <Field label="Lordo da cedolino">
              <MoneyInput value={reale.lordoReale || ""} onChange={(v) => update("lordoReale", v)} placeholder="es. 2208.87" dark={dark} />
            </Field>
            <Field label="Netto in busta">
              <MoneyInput value={reale.nettoReale || ""} onChange={(v) => update("nettoReale", v)} placeholder="es. 1831.00" dark={dark} />
            </Field>
            <Field label="Ticket effettivi">
              <MoneyInput value={reale.ticketReale || ""} onChange={(v) => update("ticketReale", v)} placeholder="es. 152.00" dark={dark} />
            </Field>
            <Field label="Note">
              <TextInput value={reale.note || ""} onChange={(v) => update("note", v)} placeholder="anomalie, conguagli…" dark={dark} />
            </Field>
          </div>
        </Card>
      </div>

      {(lordoReale > 0 || nettoReale > 0) && (
        <Card T={T} dark={dark}>
          <CardHeader T={T} title="Scostamenti" subtitle="Reale meno previsto" />
          <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {lordoReale > 0 && <DiffCard T={T} label="Lordo" diff={diffLordo} />}
            {nettoReale > 0 && <DiffCard T={T} label="Netto" diff={diffNetto} />}
            {ticketReale > 0 && <DiffCard T={T} label="Ticket" diff={diffTicket} />}
          </div>
        </Card>
      )}

      {storico.length > 0 && (
        <Card T={T} dark={dark}>
          <CardHeader T={T} title="Storico mensile" subtitle={`Ultimi ${storico.length} mesi registrati`} />
          <div className="p-2 overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-max">
              <thead>
                <tr style={{ color: T.ink2 }}>
                  <th className="text-left px-3 py-2 text-[10px] uppercase tracking-[0.06em] font-semibold">Mese</th>
                  <th className="text-right px-3 py-2 text-[10px] uppercase tracking-[0.06em] font-semibold">Lordo</th>
                  <th className="text-right px-3 py-2 text-[10px] uppercase tracking-[0.06em] font-semibold">Netto</th>
                  <th className="text-right px-3 py-2 text-[10px] uppercase tracking-[0.06em] font-semibold">Ticket</th>
                  <th className="text-right px-3 py-2 text-[10px] uppercase tracking-[0.06em] font-semibold">In tasca</th>
                </tr>
              </thead>
              <tbody>
                {storico.map(([mese, v]) => {
                  const lo = parseFloat(v.lordoReale) || 0;
                  const ne = parseFloat(v.nettoReale) || 0;
                  const ti = parseFloat(v.ticketReale) || 0;
                  return (
                    <tr key={mese} style={{ borderTop: `1px solid ${T.line}` }}>
                      <td className="px-3 py-2.5 capitalize font-medium" style={{ color: T.ink }}>
                        {new Date(mese + "-01").toLocaleDateString("it-IT", { month: "short", year: "numeric" })}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: T.ink2 }}>{fmtEUR(lo)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: T.ink }}>{fmtEUR(ne)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: T.positive }}>{ti > 0 ? fmtEUR(ti) : "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold" style={{ color: T.accent }}>{fmtEUR(ne + ti)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function CompareRow({ T, label, value, accent, big }) {
  return (
    <div className="flex items-baseline justify-between py-1">
      <span className="text-sm" style={{ color: T.ink2 }}>{label}</span>
      <span className={`tabular-nums ${big ? "text-2xl font-medium" : "text-base font-medium"}`}
        style={{ color: accent || T.ink }}>{value}</span>
    </div>
  );
}

function DiffCard({ T, label, diff }) {
  const isZero = Math.abs(diff) < 0.01;
  const positive = diff > 0;
  const color = isZero ? T.ink2 : (positive ? T.positive : T.negative);
  const Icon = isZero ? Minus : (positive ? ArrowUpRight : ArrowDownRight);
  return (
    <div className="rounded-md p-4" style={{ background: T.lineSoft, border: `1px solid ${T.line}` }}>
      <div className="text-[10px] uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>{label}</div>
      <div className="text-2xl font-medium mt-1 tabular-nums flex items-center gap-1.5" style={{ color }}>
        <Icon size={18} />
        {isZero ? "0,00 €" : `${positive ? "+" : ""}${fmtEUR(diff)}`}
      </div>
      <div className="text-[11px] mt-1" style={{ color: T.ink2 }}>
        {isZero ? "Match perfetto" : positive ? "Ricevuto in più" : "Ricevuto in meno"}
      </div>
    </div>
  );
}

// ============================================================
// TAB: PROIEZIONI
// ============================================================
function ProiezioniTab({
  T, dark, contratto, voci, scattiCfg, fissi, contribCfg, irpefCfg, rateiCfg, saldi, pagaOrariaCorrente,
}) {
  const [aumentoAnnuo, setAumentoAnnuo] = useState("1.5");
  const [oreMensili, setOreMensili] = useState("168");
  const [orizzonte, setOrizzonte] = useState("10");

  const proiezioni = useMemo(() => {
    const anniProiezione = parseInt(orizzonte) || 10;
    const oreMese = parseFloat(oreMensili) || 168;
    const aumentoCCNL = (parseFloat(aumentoAnnuo) || 0) / 100;
    const baseAttuale = parseFloat(voci.retribuzioneBase) || 0;
    const aumentoScatto = parseFloat(voci.aumentoPerScattoOrario) || 0;
    const rolEx = parseFloat(voci.rolExFest) || 0;
    const edrOra = parseFloat(voci.edrCcnl) || 0;
    const intervalloScatti = parseInt(scattiCfg.intervallo) || 2;
    const maxScatti = parseInt(scattiCfg.massimo) || 5;
    const aliqTfr = (parseFloat(rateiCfg.aliquotaTFR) || 7.41) / 100;
    const rivalTfr = (parseFloat(rateiCfg.rivalutazioneTFR) || 1.5) / 100;
    const tfrAccumulato = parseFloat(saldi.tfrAccumulato) || 0;

    const oggi = new Date();
    const annoCorrente = oggi.getFullYear();
    const rows = [];

    let tfrCumulato = tfrAccumulato;
    let baseInflazionata = baseAttuale;
    let aumentoScattoInflazionato = aumentoScatto;
    let rolExInflazionato = rolEx;
    let edrInflazionato = edrOra;

    for (let i = 0; i < anniProiezione; i++) {
      const annoTarget = annoCorrente + i;
      const dataFineAnno = new Date(annoTarget, 11, 31);
      const scatti = calcolaScatti(contratto.dataAssunzione, dataFineAnno, intervalloScatti, maxScatti);

      if (i > 0) {
        baseInflazionata *= (1 + aumentoCCNL);
        aumentoScattoInflazionato *= (1 + aumentoCCNL);
        rolExInflazionato *= (1 + aumentoCCNL);
        edrInflazionato *= (1 + aumentoCCNL);
      }

      const valoreScattiAnno = aumentoScattoInflazionato * scatti;
      const pagaOraAnno = baseInflazionata + valoreScattiAnno + rolExInflazionato + edrInflazionato;

      const lordoMensile = pagaOraAnno * oreMese + (parseFloat(fissi.edrFisso) || 0);
      const lordoAnnuo = lordoMensile * 13.5;

      const tfrAnno = lordoAnnuo * aliqTfr;
      tfrCumulato = tfrCumulato * (1 + rivalTfr) + tfrAnno;

      const aliqContrib = ((parseFloat(contribCfg.inps) || 0) +
        (parseFloat(contribCfg.inpsCigs) || 0) + (parseFloat(contribCfg.fis) || 0)) / 100;
      const contributiAnno = lordoAnnuo * aliqContrib;
      const irpefStimataAnno = (parseFloat(irpefCfg.irpefMensileStimata) || 0) * 12 +
        (parseFloat(irpefCfg.rataAddRegionale) || 0) * 12 +
        (parseFloat(irpefCfg.rataAddComunale) || 0) * 12;
      const lordoCorrente = pagaOrariaCorrente * oreMese * 13.5 + (parseFloat(fissi.edrFisso) || 0) * 13.5;
      const fattoreScala = lordoCorrente > 0 ? lordoAnnuo / lordoCorrente : 1;
      const irpefAnno = irpefStimataAnno * fattoreScala;

      const nettoAnno = lordoAnnuo - contributiAnno - irpefAnno;

      rows.push({
        anno: annoTarget, scatti, pagaOraAnno, lordoMensile, lordoAnnuo,
        nettoAnno, contributiAnno, irpefAnno, tfrAnno, tfrCumulato,
      });
    }
    return rows;
  }, [orizzonte, oreMensili, aumentoAnnuo, voci, scattiCfg, fissi, contribCfg, irpefCfg, rateiCfg, saldi, contratto.dataAssunzione, pagaOrariaCorrente]);

  return (
    <div className="space-y-4">
      <Card T={T} dark={dark}>
        <CardHeader T={T} title="Parametri della simulazione"
          subtitle="Personalizza l'orizzonte temporale e gli aumenti contrattuali stimati" />
        <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Orizzonte" hint="anni">
            <NumberInput value={orizzonte} onChange={setOrizzonte} suffix="anni" dark={dark} />
          </Field>
          <Field label="Ore mese" hint="standard 168">
            <NumberInput value={oreMensili} onChange={setOreMensili} suffix="h" dark={dark} />
          </Field>
          <Field label="Aumento CCNL annuo" hint="rinnovo stimato">
            <NumberInput value={aumentoAnnuo} onChange={setAumentoAnnuo} suffix="%" step="0.1" dark={dark} />
          </Field>
        </div>
      </Card>

      {proiezioni.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <BigStat T={T} dark={dark} accent={T.accent} icon={Banknote}
            label={`TFR al ${proiezioni[proiezioni.length - 1].anno}`}
            value={fmtEUR(proiezioni[proiezioni.length - 1].tfrCumulato)}
            sub={`${fmtEUR(proiezioni[proiezioni.length - 1].tfrCumulato - parseFloat(saldi.tfrAccumulato))} accumulati`} />
          <BigStat T={T} dark={dark} accent={T.positive} icon={TrendingUp}
            label={`Netto annuo ${proiezioni[proiezioni.length - 1].anno}`}
            value={fmtEUR(proiezioni[proiezioni.length - 1].nettoAnno)}
            sub="stima dopo rinnovi" />
          <BigStat T={T} dark={dark} accent={T.warning} icon={ArrowUpRight}
            label="Crescita lordo annuo"
            value={`+${fmtEUR(proiezioni[proiezioni.length - 1].lordoAnnuo - proiezioni[0].lordoAnnuo)}`}
            sub={`${proiezioni[0].anno} → ${proiezioni[proiezioni.length - 1].anno}`} />
        </div>
      )}

      <Card T={T} dark={dark}>
        <CardHeader T={T} title="Dettaglio anno per anno"
          subtitle="Stipendi, scatti, TFR cumulato" />
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-sm min-w-max">
            <thead>
              <tr style={{ color: T.ink2 }}>
                <th className="text-left px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">Anno</th>
                <th className="text-center px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">Scatti</th>
                <th className="text-right px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">€/h</th>
                <th className="text-right px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">Lordo/mese</th>
                <th className="text-right px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">Lordo/anno</th>
                <th className="text-right px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">Netto/anno</th>
                <th className="text-right px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">TFR anno</th>
                <th className="text-right px-4 py-2.5 text-[10px] uppercase tracking-[0.06em] font-semibold">TFR totale</th>
              </tr>
            </thead>
            <tbody>
              {proiezioni.map((r) => (
                <tr key={r.anno} style={{ borderTop: `1px solid ${T.line}` }}>
                  <td className="px-4 py-2.5 tabular-nums font-semibold" style={{ color: T.ink }}>{r.anno}</td>
                  <td className="px-4 py-2.5 text-center tabular-nums" style={{ color: T.accent, fontWeight: 500 }}>{r.scatti}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums" style={{ color: T.ink2 }}>
                    {r.pagaOraAnno.toFixed(2).replace(".", ",")}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums" style={{ color: T.ink2 }}>{fmtEUR(r.lordoMensile)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-medium" style={{ color: T.ink }}>{fmtEUR(r.lordoAnnuo)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-medium" style={{ color: T.positive }}>{fmtEUR(r.nettoAnno)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums" style={{ color: T.ink2 }}>+{fmtEUR(r.tfrAnno)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-semibold" style={{ color: T.accent }}>{fmtEUR(r.tfrCumulato)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="rounded-md p-4 text-xs leading-relaxed"
        style={{ background: T.lineSoft, border: `1px dashed ${T.line}`, color: T.ink2 }}>
        <strong style={{ color: T.ink }}>Note metodologiche.</strong>{" "}
        Il TFR è calcolato come {rateiCfg.aliquotaTFR}% del lordo annuo (formula CCNL: lordo ÷ 13,5)
        con rivalutazione del {rateiCfg.rivalutazioneTFR}% annuo (1,5% fisso + 75% inflazione media).
        Le ferie/ROL annue (208h e 88h) sono i ratei standard del CCNL Logistica Liv. 5.
        L'IRPEF è una stima approssimata scalata sul lordo: per calcoli precisi consulta sempre il commercialista.
      </div>
    </div>
  );
}

// ============================================================
// RICHIAMI PANEL
// ============================================================
function RichiamiPanel({ richiami, setRichiami, dark, T, meseCalcolo }) {
  const add = () => {
    setRichiami((arr) => [...arr, {
      id: uid(), data: ymd(new Date()), tipo: "verbale", motivo: "",
      oreDecurtate: "", importoMulta: "", note: "",
    }]);
  };
  const update = (id, field, value) =>
    setRichiami((arr) => arr.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  const remove = (id) => {
    if (!confirm("Rimuovere questo richiamo?")) return;
    setRichiami((arr) => arr.filter((r) => r.id !== id));
  };

  return (
    <section className="mb-4 fade-in">
      <Card T={T} dark={dark}>
        <CardHeader T={T} title="Registro richiami e multe"
          subtitle="Storico personale dei provvedimenti disciplinari"
          action={
            <button onClick={add}
              className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-opacity hover:opacity-90"
              style={{ color: "#ffffff", background: T.negative, border: `1px solid ${T.negative}` }}>
              <Plus size={12} /> Aggiungi
            </button>
          } />

        <div className="p-5">
          {richiami.length === 0 ? (
            <p className="text-sm" style={{ color: T.ink2 }}>
              Nessun richiamo registrato.
            </p>
          ) : (
            <div className="space-y-3">
              {[...richiami].sort((a, b) => new Date(b.data) - new Date(a.data)).map((r) => {
                const inThisMonth = sameMonth(new Date(r.data), meseCalcolo);
                return (
                  <div key={r.id} className="rounded-md p-4"
                    style={{ background: T.lineSoft, border: `1px solid ${inThisMonth ? T.negative + "55" : T.line}` }}>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                      <div className="sm:col-span-3">
                        <Field label="Data">
                          <DateInput value={r.data} onChange={(v) => update(r.id, "data", v)} dark={dark} />
                        </Field>
                      </div>
                      <div className="sm:col-span-3">
                        <Field label="Tipo">
                          <select value={r.tipo} onChange={(e) => update(r.id, "tipo", e.target.value)}
                            className="w-full px-3 py-2 bg-transparent outline-none text-sm"
                            style={{ background: T.cardBg, color: T.ink, border: `1px solid ${T.line}`, borderRadius: 6 }}>
                            <option value="verbale">Verbale</option>
                            <option value="lettera">Lettera scritta</option>
                            <option value="multa">Multa</option>
                            <option value="sospensione">Sospensione</option>
                          </select>
                        </Field>
                      </div>
                      <div className="sm:col-span-6">
                        <Field label="Motivo">
                          <TextInput value={r.motivo} onChange={(v) => update(r.id, "motivo", v)}
                            placeholder="es. ritardo, errore consegna…" dark={dark} />
                        </Field>
                      </div>
                      <div className="sm:col-span-3">
                        <Field label="Ore decurtate">
                          <NumberInput value={r.oreDecurtate} onChange={(v) => update(r.id, "oreDecurtate", v)}
                            suffix="h" step="0.5" dark={dark} />
                        </Field>
                      </div>
                      <div className="sm:col-span-3">
                        <Field label="Importo multa">
                          <MoneyInput value={r.importoMulta} onChange={(v) => update(r.id, "importoMulta", v)} dark={dark} />
                        </Field>
                      </div>
                      <div className="sm:col-span-5">
                        <Field label="Note">
                          <TextInput value={r.note} onChange={(v) => update(r.id, "note", v)}
                            placeholder="dettagli, contestazione…" dark={dark} />
                        </Field>
                      </div>
                      <div className="sm:col-span-1 flex sm:justify-end pt-5">
                        <button onClick={() => remove(r.id)}
                          className="w-9 h-9 rounded-md flex items-center justify-center transition-opacity hover:opacity-80"
                          style={{ color: T.negative, border: `1px solid ${T.line}`, background: T.cardBg }}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {richiami.length > 0 && (
            <div className="mt-4 pt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs"
              style={{ borderTop: `1px solid ${T.line}` }}>
              <div>
                <div className="uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>Totale</div>
                <div className="text-lg font-medium tabular-nums mt-0.5" style={{ color: T.ink }}>{richiami.length}</div>
              </div>
              <div>
                <div className="uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>Ore decurtate</div>
                <div className="text-lg font-medium tabular-nums mt-0.5" style={{ color: T.ink }}>
                  {richiami.reduce((s, r) => s + (parseFloat(r.oreDecurtate) || 0), 0)} h
                </div>
              </div>
              <div>
                <div className="uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>Multe totali</div>
                <div className="text-lg font-medium tabular-nums mt-0.5" style={{ color: T.negative }}>
                  {fmtEUR(richiami.reduce((s, r) => s + (parseFloat(r.importoMulta) || 0), 0))}
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>
    </section>
  );
}

// ============================================================
// SETTINGS PANEL
// ============================================================
function SettingsPanel({
  profileName, setProfileName, contratto, setContratto, voci, setVoci,
  scattiCfg, setScattiCfg, fissi, setFissi, contribCfg, setContribCfg,
  irpefCfg, setIrpefCfg, ticketCfg, setTicketCfg, rateiCfg, setRateiCfg,
  saldi, setSaldi, pattern, setPattern,
  numScatti, valoreScatti, resetDefaults, dark, T,
}) {
  return (
    <section className="mb-4 fade-in">
      <Card T={T} dark={dark}>
        <CardHeader T={T} title="Impostazioni del profilo"
          subtitle="Parametri contrattuali, ratei e aliquote — dati precaricati dal cedolino GEA"
          action={
            <button onClick={resetDefaults}
              className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-opacity hover:opacity-80"
              style={{ color: T.ink, border: `1px solid ${T.line}`, background: T.lineSoft }}>
              <RotateCcw size={11} /> Ripristina default
            </button>
          } />

        <div className="p-5 space-y-6">
          <SettingGroup label="Profilo & contratto" T={T}>
            <Field label="Nome profilo"><TextInput value={profileName} onChange={setProfileName} dark={dark} /></Field>
            <Field label="Qualifica"><TextInput value={contratto.qualifica} onChange={(v) => setContratto({ ...contratto, qualifica: v })} dark={dark} /></Field>
            <Field label="Livello"><TextInput value={contratto.livello} onChange={(v) => setContratto({ ...contratto, livello: v })} dark={dark} /></Field>
            <Field label="Data assunzione" hint="per gli scatti">
              <DateInput value={contratto.dataAssunzione} onChange={(v) => setContratto({ ...contratto, dataAssunzione: v })} dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Pattern turni alternati" T={T}>
            <Field label="Settimana corrente" hint="alternanza automatica">
              <select value={pattern.settimanaCorrente}
                onChange={(e) => setPattern({ ...pattern, settimanaCorrente: e.target.value })}
                className="w-full px-3 py-2 bg-transparent outline-none text-sm"
                style={{ background: T.cardBg, color: T.ink, border: `1px solid ${T.line}`, borderRadius: 6 }}>
                <option value="mattino">Mattino</option>
                <option value="pomeriggio">Pomeriggio</option>
              </select>
            </Field>
            <Field label="Lunedì di riferimento" hint="da cui parte l'alternanza">
              <DateInput value={pattern.riferimento} onChange={(v) => setPattern({ ...pattern, riferimento: v })} dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Saldi iniziali (da busta paga)" T={T}>
            <Field label="Ferie residue (ore)">
              <NumberInput value={saldi.ferieResidueOre} onChange={(v) => setSaldi({ ...saldi, ferieResidueOre: parseFloat(v) || 0 })} suffix="h" step="0.5" dark={dark} />
            </Field>
            <Field label="Permessi residui (ore)">
              <NumberInput value={saldi.rolResidueOre} onChange={(v) => setSaldi({ ...saldi, rolResidueOre: parseFloat(v) || 0 })} suffix="h" step="0.5" dark={dark} />
            </Field>
            <Field label="TFR accumulato">
              <MoneyInput value={saldi.tfrAccumulato} onChange={(v) => setSaldi({ ...saldi, tfrAccumulato: parseFloat(v) || 0 })} dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Voci orarie (€ / ora)" T={T}>
            <Field label="Retribuzione base">
              <MoneyInput value={voci.retribuzioneBase} onChange={(v) => setVoci({ ...voci, retribuzioneBase: parseFloat(v) || 0 })} step="0.00001" dark={dark} />
            </Field>
            <Field label="Aumento per scatto">
              <MoneyInput value={voci.aumentoPerScattoOrario} onChange={(v) => setVoci({ ...voci, aumentoPerScattoOrario: parseFloat(v) || 0 })} step="0.00001" dark={dark} />
            </Field>
            <Field label="ROL / ex festività">
              <MoneyInput value={voci.rolExFest} onChange={(v) => setVoci({ ...voci, rolExFest: parseFloat(v) || 0 })} step="0.00001" dark={dark} />
            </Field>
            <Field label="EDR CCNL orario">
              <MoneyInput value={voci.edrCcnl} onChange={(v) => setVoci({ ...voci, edrCcnl: parseFloat(v) || 0 })} step="0.00001" dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Scatti di anzianità" T={T}>
            <Field label="Intervallo (anni)" hint="CCNL: 2">
              <NumberInput value={scattiCfg.intervallo} onChange={(v) => setScattiCfg({ ...scattiCfg, intervallo: parseFloat(v) || 0 })} suffix="anni" dark={dark} />
            </Field>
            <Field label="Numero massimo" hint="CCNL: 5">
              <NumberInput value={scattiCfg.massimo} onChange={(v) => setScattiCfg({ ...scattiCfg, massimo: parseInt(v) || 0 })} dark={dark} />
            </Field>
            <Field label="Calcolati ora" hint="auto">
              <div className="px-3 py-2 rounded-md text-sm tabular-nums flex items-center gap-2 font-medium"
                style={{ background: T.lineSoft, border: `1px solid ${T.line}`, color: T.accent }}>
                <CalIcon size={13} /> {numScatti} · +{fmtEUR(valoreScatti)}/h
              </div>
            </Field>
          </SettingGroup>

          <SettingGroup label="Ratei annui" T={T}>
            <Field label="Ferie/anno" hint="208h = 26 gg">
              <NumberInput value={rateiCfg.ferieAnnueOre} onChange={(v) => setRateiCfg({ ...rateiCfg, ferieAnnueOre: parseFloat(v) || 0 })} suffix="h" dark={dark} />
            </Field>
            <Field label="Permessi/anno" hint="CCNL: 88h">
              <NumberInput value={rateiCfg.rolAnnuoOre} onChange={(v) => setRateiCfg({ ...rateiCfg, rolAnnuoOre: parseFloat(v) || 0 })} suffix="h" dark={dark} />
            </Field>
            <Field label="Aliquota TFR" hint="lordo ÷ 13,5">
              <NumberInput value={rateiCfg.aliquotaTFR} onChange={(v) => setRateiCfg({ ...rateiCfg, aliquotaTFR: parseFloat(v) || 0 })} suffix="%" step="0.01" dark={dark} />
            </Field>
            <Field label="Rivalutazione TFR" hint="annua media">
              <NumberInput value={rateiCfg.rivalutazioneTFR} onChange={(v) => setRateiCfg({ ...rateiCfg, rivalutazioneTFR: parseFloat(v) || 0 })} suffix="%" step="0.1" dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Ticket pasto" T={T}>
            <Field label="Valore ticket">
              <MoneyInput value={ticketCfg.valore} onChange={(v) => setTicketCfg({ ...ticketCfg, valore: parseFloat(v) || 0 })} dark={dark} />
            </Field>
            <Field label="Ore minime per maturare" hint="default 4">
              <NumberInput value={ticketCfg.oreMinime} onChange={(v) => setTicketCfg({ ...ticketCfg, oreMinime: parseFloat(v) || 0 })} suffix="h" step="0.5" dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Componenti fisse mensili" T={T}>
            <Field label="EDR fisso (su 168h)">
              <MoneyInput value={fissi.edrFisso} onChange={(v) => setFissi({ ...fissi, edrFisso: parseFloat(v) || 0 })} dark={dark} />
            </Field>
            <Field label="Contributo EBILOG">
              <MoneyInput value={fissi.ebilog} onChange={(v) => setFissi({ ...fissi, ebilog: parseFloat(v) || 0 })} dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Aliquote contributive (% sul lordo)" T={T}>
            <Field label="INPS dipendente">
              <NumberInput value={contribCfg.inps} onChange={(v) => setContribCfg({ ...contribCfg, inps: parseFloat(v) || 0 })} suffix="%" step="0.001" dark={dark} />
            </Field>
            <Field label="INPS CIGS L.234/2021">
              <NumberInput value={contribCfg.inpsCigs} onChange={(v) => setContribCfg({ ...contribCfg, inpsCigs: parseFloat(v) || 0 })} suffix="%" step="0.001" dark={dark} />
            </Field>
            <Field label="Fondo Integr. Salariale">
              <NumberInput value={contribCfg.fis} onChange={(v) => setContribCfg({ ...contribCfg, fis: parseFloat(v) || 0 })} suffix="%" step="0.001" dark={dark} />
            </Field>
          </SettingGroup>

          <SettingGroup label="Imposte stimate (€/mese)" T={T} last>
            <Field label="IRPEF mensile" hint="da cedolino">
              <MoneyInput value={irpefCfg.irpefMensileStimata} onChange={(v) => setIrpefCfg({ ...irpefCfg, irpefMensileStimata: parseFloat(v) || 0 })} dark={dark} />
            </Field>
            <Field label="Rata add. Regionale">
              <MoneyInput value={irpefCfg.rataAddRegionale} onChange={(v) => setIrpefCfg({ ...irpefCfg, rataAddRegionale: parseFloat(v) || 0 })} dark={dark} />
            </Field>
            <Field label="Rata add. Comunale">
              <MoneyInput value={irpefCfg.rataAddComunale} onChange={(v) => setIrpefCfg({ ...irpefCfg, rataAddComunale: parseFloat(v) || 0 })} dark={dark} />
            </Field>
          </SettingGroup>
        </div>
      </Card>
    </section>
  );
}

function SettingGroup({ label, children, T, last }) {
  return (
    <div className={last ? "" : "pb-6"} style={!last ? { borderBottom: `1px solid ${T.line}` } : {}}>
      <div className="text-[11px] uppercase tracking-[0.08em] font-semibold mb-3" style={{ color: T.ink2 }}>{label}</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">{children}</div>
    </div>
  );
}

// ============================================================
// SHARED COMPONENTS
// ============================================================
function KPI({ T, label, value, sublabel, accent, delta, deltaUnit }) {
  const showDelta = delta != null && Math.abs(delta) > 0.01;
  const positive = delta > 0;
  return (
    <div className="rounded-xl p-4" style={{ background: T.cardBg, border: `1px solid ${T.line}` }}>
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className="text-[10px] uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>{label}</span>
        {showDelta && (
          <span className="text-[10px] tabular-nums font-semibold flex items-center gap-0.5"
            style={{ color: positive ? T.positive : T.negative }}>
            {positive ? <ArrowUpRight size={10} /> : <ArrowDownRight size={10} />}
            {positive ? "+" : ""}{delta.toFixed(1)}{deltaUnit}
          </span>
        )}
      </div>
      <div className="text-xl sm:text-2xl font-medium tabular-nums" style={{ color: accent || T.ink }}>{value}</div>
      <div className="text-[11px] mt-0.5" style={{ color: T.ink2 }}>{sublabel}</div>
    </div>
  );
}

function MiniStat({ T, label, value, sub }) {
  return (
    <div className="rounded-md p-3" style={{ background: T.lineSoft, border: `1px solid ${T.line}` }}>
      <div className="text-[10px] uppercase tracking-[0.06em] font-semibold mb-1" style={{ color: T.ink2 }}>{label}</div>
      <div className="text-lg font-medium tabular-nums" style={{ color: T.ink }}>{value}</div>
      {sub && <div className="text-[10px] mt-0.5" style={{ color: T.ink2 }}>{sub}</div>}
    </div>
  );
}

function BigStat({ T, dark, accent, icon: Icon, label, value, sub }) {
  return (
    <div className="rounded-xl p-5" style={{ background: T.cardBg, border: `1px solid ${T.line}` }}>
      <div className="flex items-center gap-3 mb-3">
        <div className="w-9 h-9 flex items-center justify-center rounded-md"
          style={{ background: accent + "15", color: accent, border: `1px solid ${accent}33` }}>
          <Icon size={15} />
        </div>
        <div className="text-[10px] uppercase tracking-[0.06em] font-semibold" style={{ color: T.ink2 }}>{label}</div>
      </div>
      <div className="text-2xl sm:text-3xl font-medium tabular-nums" style={{ color: accent }}>{value}</div>
      {sub && <div className="text-xs mt-1" style={{ color: T.ink2 }}>{sub}</div>}
    </div>
  );
}

function BreakdownRow({ T, label, value, positive, negative }) {
  const color = positive ? T.positive : (negative ? T.negative : T.ink);
  return (
    <div className="flex items-baseline justify-between">
      <span style={{ color: T.ink2 }}>{label}</span>
      <span className="tabular-nums font-medium" style={{ color }}>{value}</span>
    </div>
  );
}
