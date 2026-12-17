import { useState } from 'react';
import { RotateCcw, Languages } from 'lucide-react';
import { copy, LabModule, Lang } from './i18n';
import { Module1Collision } from './components/Module1Collision';
import { Module2Recoil } from './components/Module2Recoil';
import { Module3Safety } from './components/Module3Safety';

export default function App() {
  const [lang, setLang] = useState<Lang>('bn');
  const [activeModule, setActiveModule] = useState<LabModule>('collision');
  const [resetSignal, setResetSignal] = useState<number>(0);

  const t = copy[lang];

  const modules: Array<{ id: LabModule; fullLabel: string; shortLabel: string }> = [
    { id: 'collision', fullLabel: t.tabs.collision, shortLabel: t.tabsShort.collision },
    { id: 'recoil', fullLabel: t.tabs.recoil, shortLabel: t.tabsShort.recoil },
    { id: 'safety', fullLabel: t.tabs.safety, shortLabel: t.tabsShort.safety },
  ];

  const handleGlobalReset = () => {
    setResetSignal((n) => n + 1);
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-sky-50 text-slate-950 flex flex-col">
      {/* TOP NAVIGATION & BRANDING BAR */}
      <header className="sticky top-0 z-30 shrink-0 bg-white/95 backdrop-blur-md border-b border-sky-200 shadow-xs">
        <div className="max-w-[1640px] mx-auto px-4 py-2 flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
          {/* Left: Dynamic Studio Title */}
          <div className="min-w-0 shrink">
            <h1 className="font-display text-[15px] xl:text-[17px] font-extrabold tracking-tight text-slate-950 truncate">
              {t.studioTitle}
            </h1>
          </div>

          {/* Center: 3 Interactive Lab Mode Tabs (Pill Navigation) */}
          <nav
            aria-label="Physics Simulation Modules"
            className="order-3 lg:order-2 w-full lg:w-auto flex items-center justify-center gap-1 p-1 bg-sky-50 border border-sky-200 rounded-full overflow-x-auto"
          >
            {modules.map((mod) => {
              const isActive = activeModule === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => setActiveModule(mod.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-white/80'
                  }`}
                >
                  <span className="hidden 2xl:inline">{mod.fullLabel}</span>
                  <span className="2xl:hidden">{mod.shortLabel}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Language Switcher, Reset Button & Bold Red Institution Badge */}
          <div className="order-2 lg:order-3 flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-full bg-sky-50 border border-sky-200">
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`px-2.5 py-1 rounded-full text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  lang === 'bn'
                    ? 'bg-slate-950 text-white'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1 rounded-full text-xs font-bold transition whitespace-nowrap cursor-pointer inline-flex items-center gap-1 ${
                  lang === 'en'
                    ? 'bg-slate-950 text-white'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                <Languages className="w-3 h-3" />
                <span>English</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleGlobalReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer"
              title={t.reset}
            >
              <RotateCcw className="w-3.5 h-3.5 text-emerald-700" />
              <span>{t.reset}</span>
            </button>

            <span className="bg-rose-50 border border-rose-300 text-rose-600 font-extrabold px-3 py-1 rounded-full text-sm whitespace-nowrap shrink-0">
              উদ্ভাস
            </span>
          </div>
        </div>
      </header>

      {/* MAIN STUDIO WORKSPACE */}
      <main className="flex-1 min-h-0 max-w-[1640px] w-full mx-auto p-3 flex flex-col">
        {activeModule === 'collision' && (
          <Module1Collision lang={lang} resetSignal={resetSignal} />
        )}
        {activeModule === 'recoil' && (
          <Module2Recoil lang={lang} resetSignal={resetSignal} />
        )}
        {activeModule === 'safety' && (
          <Module3Safety lang={lang} resetSignal={resetSignal} />
        )}
      </main>
    </div>
  );
}
