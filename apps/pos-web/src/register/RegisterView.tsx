// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { RegisterVM } from './registerVm';

export const RegisterViewCss = `.rgx-a0:active { transform:scale(.97) !important; }
.rgx-a1:active { transform:scale(.95) !important; }
.rgx-a2:active { transform:scale(.9) !important; }
.rgx-a3:active { transform:scale(.96) !important; }
.rgx-f4:focus { background:var(--raised) !important; box-shadow:inset 0 0 0 2px var(--accent) !important; }
.rgx-a5:active { transform:scale(.93) !important; background:var(--sunken) !important; }
.rgx-a6:active { transform:scale(.98) !important; }
.rgx-a7:active { background:var(--sunken) !important; }
.rgx-a8:active { transform:scale(.92) !important; }
.rgx-a9:active { transform:scale(.94) !important; background:var(--sunken) !important; }`;

export function RegisterView({ vm }: { vm: RegisterVM }) {
  return (
    <section ref={vm.rgRef} data-screen-label="Ouverture & Clôture de caisse" aria-label="Ouverture et clôture de caisse" style={css(`position:absolute;inset:0;z-index:3;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.rgOp};transform:translateX(${vm.rgX});visibility:${vm.rgVis};pointer-events:${vm.rgPE};transition:${vm.rgTrans};`)}>
      <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
        <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="rgx-a0">
          <span style={css(`width:38px;height:38px;border-radius:12px;background:var(--ink);color:var(--canvas);display:grid;place-items:center;font-family:'Newsreader',serif;font-style:italic;font-size:25px;line-height:1;padding-bottom:4px;`)}>
            {vm.bizMark}
          </span>
          <span style={css(`display:flex;flex-direction:column;line-height:1.15;`)}>
            <span style={css(`font-size:15px;font-weight:600;letter-spacing:-0.01em;`)}>
              {vm.bizName}
            </span>
            <span style={css(`font-size:12px;color:var(--ink2);`)}>
              {vm.termLabel}
            </span>
          </span>
          <svg width="15" height="15" viewBox="0 0 24 24" style={css(`flex:none;margin-left:5px;fill:var(--ink2);`)}>
            <rect x="3" y="3" width="7.5" height="7.5" rx="2.2" />
            <rect x="13.5" y="3" width="7.5" height="7.5" rx="2.2" />
            <rect x="3" y="13.5" width="7.5" height="7.5" rx="2.2" />
            <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2.2" />
          </svg>
        </button>
        <div style={css(`flex:1;`)} />
        <button data-nwind="1" onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="rgx-a1">
          <span style={css(`position:relative;width:18px;height:18px;flex:none;display:grid;place-items:center;`)}>
            <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;animation:${vm.nwSpin};`)}>
              <path d={vm.nwIcon} />
            </svg>
            <span style={css(`position:absolute;right:-3px;bottom:-2px;width:8px;height:8px;border-radius:50%;background:${vm.nwDot};box-shadow:0 0 0 2px ${vm.nwBg};transition:background-color 320ms ease;`)} />
          </span>
          {vm.nwHasLabel && (
            <>
              <span style={css(`font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                {vm.nwLabel}
              </span>
            </>
          )}
        </button>
        <div style={css(`display:flex;flex-direction:column;align-items:flex-end;line-height:1.2;margin-right:6px;`)}>
          <span style={css(`font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-0.01em;`)}>
            {vm.clock}
          </span>
          <span style={css(`font-size:12px;color:var(--ink2);`)}>
            {vm.dateLabel}
          </span>
        </div>
        <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="rgx-a2">
          {vm.isLight && (
            <>
              <span style={css(`width:18px;height:18px;border-radius:50%;box-shadow:inset 5px -3px 0 0 var(--ink);transform:rotate(-15deg);`)} />
            </>
          )}
          {vm.isDark && (
            <>
              <span style={css(`width:10px;height:10px;border-radius:50%;background:var(--ink);box-shadow:0 0 0 3px var(--sunken), 0 0 0 5px var(--ink);`)} />
            </>
          )}
        </button>
        <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="rgx-a3">
          <span style={css(`width:38px;height:38px;border-radius:50%;background:var(--ink);color:var(--canvas);display:grid;place-items:center;font-size:13px;font-weight:600;letter-spacing:.02em;`)}>
            {vm.sesInitials}
          </span>
          <span style={css(`display:flex;flex-direction:column;line-height:1.15;`)}>
            <span style={css(`font-size:13.5px;font-weight:600;`)}>
              {vm.sesFirst}
            </span>
            <span style={css(`font-size:11.5px;color:var(--ink2);`)}>
              {vm.sesRole}
            </span>
          </span>
        </button>
      </header>
      <div data-rgtitle="1" style={css(`flex:none;display:flex;align-items:center;gap:16px;padding:2px 24px 12px 30px;min-width:0;`)}>
        <div style={css(`display:flex;align-items:baseline;gap:14px;flex:1;min-width:0;`)}>
          <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
            {vm.rg.h1}
          </h1>
          <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
            {vm.rg.sub}
          </span>
        </div>
        <div role="tablist" style={css(`position:relative;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));width:330px;height:52px;padding:4px;border-radius:18px;background:var(--sunken);flex:none;opacity:${vm.rg.tabsOp};pointer-events:${vm.rg.tabsPE};transition:opacity 240ms ease;`)}>
          <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:${vm.rg.tabThumb};width:calc((100% - 8px) / 2);border-radius:14px;background:var(--raised);box-shadow:var(--shTile);transition:left 380ms cubic-bezier(.3,.9,.25,1);`)} />
          <button role="tab" aria-selected={vm.rg.isSess} onClick={vm.rgTabSess} style={css(`position:relative;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:14.5px;font-weight:600;color:${vm.rg.sessColor};transition:color 200ms ease;`)}>
            {"Session"}
          </button>
          <button role="tab" aria-selected={vm.rg.isHist} onClick={vm.rgTabHist} style={css(`position:relative;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:14.5px;font-weight:600;color:${vm.rg.histColor};transition:color 200ms ease;`)}>
            {"Historique"}
          </button>
        </div>
      </div>
      <div ref={vm.rgBodyRef} style={css(`position:relative;flex:1;min-height:0;padding:0 24px 22px 24px;`)}>
        {vm.rg.showOpen && (
          <>
            <div data-rgv="open" style={css(`height:100%;display:grid;grid-template-columns:var(--rg-open-cols, minmax(0, 1fr) 420px);gap:18px;`)}>
              <div style={css(`border-radius:28px;background:var(--surface);padding:30px 32px;display:flex;flex-direction:column;gap:22px;min-height:0;`)}>
                <div data-rgs="1" style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                  <span style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                    <span style={css(`width:8px;height:8px;border-radius:50%;background:var(--ink3);`)} />
                    {"Caisse fermée"}
                  </span>
                  <span style={css(`font-family:'Newsreader',serif;font-size:40px;line-height:1.05;letter-spacing:-0.02em;`)}>
                    {"Ouvrir la caisse"}
                  </span>
                  <span style={css(`font-size:14.5px;line-height:1.5;color:var(--ink2);max-width:520px;text-wrap:pretty;`)}>
                    {"Comptez le fond de caisse placé dans le tiroir, puis confirmez. Une seule session peut être active sur ce terminal."}
                  </span>
                </div>
                <div data-rgs="2" style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:14px 20px;`)}>
                  {vm.op.facts.map((f, i0) => (
                    <Fragment key={i0}>
                      <span style={css(`display:flex;flex-direction:column;gap:3px;min-width:0;`)}>
                        <span style={css(`font-size:12px;color:var(--ink2);`)}>
                          {f.k}
                        </span>
                        <span style={css(`font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {f.v}
                        </span>
                      </span>
                    </Fragment>
                  ))}
                </div>
                <label data-rgs="3" style={css(`position:relative;display:flex;flex-direction:column;gap:6px;`)}>
                  <input value={vm.op.note} onChange={vm.rgOpenNote} placeholder="Ex. Fond complété avec des pièces de 1 DT" aria-label="Note d’ouverture" style={css(`width:100%;height:62px;border-radius:17px;background:var(--sunken);padding:22px 16px 0;font-size:15px;font-weight:500;`)} className="rgx-f4" />
                  <span style={css(`position:absolute;left:16px;top:11px;font-size:12px;color:var(--ink2);pointer-events:none;`)}>
                    {"Note d’ouverture · facultative"}
                  </span>
                </label>
                <span style={css(`flex:1;`)} />
                {vm.op.hasLast && (
                  <>
                    <div data-rgs="4" style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:var(--canvas);color:var(--ink2);font-size:13px;line-height:1.45;`)}>
                      <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17z" />
                        <path d="M12 8v4.5l3 2" />
                      </svg>
                      <span style={css(`text-wrap:pretty;`)}>
                        {vm.op.last}
                      </span>
                    </div>
                  </>
                )}
              </div>
              <div style={css(`border-radius:28px;background:var(--surface);padding:24px;display:flex;flex-direction:column;gap:12px;min-height:0;`)}>
                <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                  {"Fond de caisse initial"}
                </span>
                <div data-rgentry="open" style={css(`height:84px;border-radius:22px;background:var(--sunken);box-shadow:${vm.op.ring};display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 22px;transition:box-shadow 200ms ease;`)}>
                  <span style={css(`font-family:'Newsreader',serif;font-size:46px;line-height:1;letter-spacing:-0.02em;color:${vm.op.color};font-variant-numeric:tabular-nums lining-nums;`)}>
                    {vm.op.entry}
                  </span>
                  <span style={css(`font-size:15px;font-weight:600;color:var(--ink2);`)}>
                    {"DT"}
                  </span>
                </div>
                <div style={css(`display:grid;grid-template-columns:repeat(4, minmax(0, 1fr));gap:6px;`)}>
                  {vm.op.quick.map((b, i1) => (
                    <Fragment key={i1}>
                      <button onClick={b.tap} style={css(`height:50px;border-radius:15px;background:${b.bg};color:${b.color};font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;display:flex;align-items:center;justify-content:center;transition:background-color 160ms ease;`)} className="rgx-a1">
                        {b.label}
                      </button>
                    </Fragment>
                  ))}
                </div>
                <div style={css(`flex:1;min-height:0;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));grid-auto-rows:minmax(0, 1fr);gap:8px;`)}>
                  {vm.rgKeysOpen.map((k, i2) => (
                    <Fragment key={i2}>
                      <button onClick={k.tap} aria-label={k.aria} style={css(`border-radius:17px;background:var(--raised);box-shadow:var(--shTile);font-size:24px;font-weight:500;display:grid;place-items:center;font-variant-numeric:tabular-nums;transition:transform 90ms ease;`)} className="rgx-a5">
                        {k.label}
                      </button>
                    </Fragment>
                  ))}
                </div>
                <button data-rgopenok="1" onClick={vm.rgDoOpen} style={css(`height:66px;border-radius:20px;background:${vm.op.okBg};color:${vm.op.okColor};box-shadow:${vm.op.okSh};display:flex;align-items:center;justify-content:space-between;padding:0 22px;font-size:16px;font-weight:600;white-space:nowrap;transition:background-color 220ms ease, color 220ms ease;`)} className="rgx-a6">
                  <span>
                    {"Ouvrir la caisse"}
                  </span>
                  <span style={css(`font-variant-numeric:tabular-nums;`)}>
                    {vm.op.okAmt}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
        {vm.rg.showActive && (
          <>
            <div data-rgv="active" style={css(`height:100%;display:grid;grid-template-columns:var(--rg-active-cols, 340px minmax(0, 1fr) 380px);gap:16px;`)}>
              <div data-rgs="1" style={css(`border-radius:28px;background:var(--surface);padding:24px 22px 20px;display:flex;flex-direction:column;gap:16px;min-height:0;`)}>
                <span style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--ok);`)}>
                  <span data-rglive="1" style={css(`width:8px;height:8px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 4px var(--okSoft);`)} />
                  {"Session ouverte"}
                </span>
                <div style={css(`display:flex;flex-direction:column;gap:2px;`)}>
                  <span style={css(`font-family:'Newsreader',serif;font-size:44px;line-height:1;letter-spacing:-0.025em;font-variant-numeric:tabular-nums lining-nums;`)}>
                    {vm.ac.dur}
                  </span>
                  <span style={css(`font-size:13px;color:var(--ink2);`)}>
                    {"depuis l’ouverture"}
                  </span>
                </div>
                <div style={css(`display:flex;flex-direction:column;`)}>
                  {vm.ac.facts.map((f, i3) => (
                    <Fragment key={i3}>
                      <div style={css(`display:flex;justify-content:space-between;gap:12px;min-height:42px;align-items:center;box-shadow:0 1px 0 var(--line);font-size:13.5px;`)}>
                        <span style={css(`color:var(--ink2);`)}>
                          {f.k}
                        </span>
                        <span style={css(`font-weight:600;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums;`)}>
                          {f.v}
                        </span>
                      </div>
                    </Fragment>
                  ))}
                </div>
                <span style={css(`flex:1;`)} />
                <div style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                  <div style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px;`)}>
                    <button onClick={vm.rgMovIn} style={css(`height:64px;border-radius:19px;background:var(--sunken);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:14px;font-weight:600;`)} className="rgx-a0">
                      <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M12 19V5M6 11l6-6 6 6" />
                      </svg>
                      {"Entrée d’espèces"}
                    </button>
                    <button onClick={vm.rgMovOut} style={css(`height:64px;border-radius:19px;background:var(--sunken);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:14px;font-weight:600;`)} className="rgx-a0">
                      <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M12 5v14M6 13l6 6 6-6" />
                      </svg>
                      {"Sortie d’espèces"}
                    </button>
                  </div>
                  <button onClick={vm.rgStartClose} style={css(`height:66px;border-radius:20px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);display:flex;align-items:center;justify-content:center;gap:9px;font-size:16px;font-weight:600;`)} className="rgx-a6">
                    <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                    </svg>
                    {"Clôturer la caisse"}
                  </button>
                </div>
              </div>
              <div data-rgs="2" style={css(`border-radius:28px;background:var(--surface);padding:24px 26px 20px;display:flex;flex-direction:column;gap:14px;min-height:0;`)}>
                <div style={css(`display:flex;align-items:flex-end;justify-content:space-between;gap:12px;`)}>
                  <span style={css(`display:flex;flex-direction:column;gap:4px;`)}>
                    <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                      {"Ventes de la session"}
                    </span>
                    <span style={css(`display:flex;align-items:baseline;gap:8px;`)}>
                      <span data-rgsales="1" style={css(`font-family:'Newsreader',serif;font-size:52px;line-height:.95;letter-spacing:-0.03em;font-variant-numeric:tabular-nums lining-nums;`)}>
                        {vm.ac.sales}
                      </span>
                      <span style={css(`font-size:16px;font-weight:600;color:var(--ink2);`)}>
                        {"DT"}
                      </span>
                    </span>
                  </span>
                  <span data-rgsub="" style={css(`font-size:13px;color:var(--ink2);text-align:right;`)}>
                    {vm.ac.salesSub}
                  </span>
                </div>
                <div style={css(`flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;`)}>
                  <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);padding:6px 0 4px;`)}>
                    {"Par moyen de paiement"}
                  </span>
                  {vm.ac.methods.map((m, i4) => (
                    <Fragment key={i4}>
                      <div style={css(`display:flex;align-items:center;gap:12px;min-height:58px;box-shadow:0 1px 0 var(--line);`)}>
                        <span style={css(`width:38px;height:38px;border-radius:12px;flex:none;background:var(--sunken);display:grid;place-items:center;`)}>
                          <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d={m.d1} />
                            <path d={m.d2} />
                          </svg>
                        </span>
                        <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;`)}>
                          <span style={css(`font-size:15px;font-weight:600;`)}>
                            {m.name}
                          </span>
                          <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                            {m.sub}
                          </span>
                        </span>
                        <span style={css(`font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                          {m.amt}
                        </span>
                      </div>
                    </Fragment>
                  ))}
                  <div style={css(`display:flex;flex-direction:column;padding-top:10px;`)}>
                    {vm.ac.extra.map((x, i5) => (
                      <Fragment key={i5}>
                        <div style={css(`display:flex;justify-content:space-between;gap:12px;min-height:40px;align-items:center;font-size:13.5px;`)}>
                          <span style={css(`color:var(--ink2);`)}>
                            {x.k}
                          </span>
                          <span style={css(`font-weight:600;font-variant-numeric:tabular-nums;color:${x.color};`)}>
                            {x.v}
                          </span>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                </div>
              </div>
              <div data-rgs="3" style={css(`border-radius:28px;background:var(--surface);padding:24px 22px 18px;display:flex;flex-direction:column;gap:14px;min-height:0;`)}>
                <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                  {"Espèces attendues dans le tiroir"}
                </span>
                {vm.ac.canSee && (
                  <>
                    <span style={css(`display:flex;align-items:baseline;gap:8px;margin-top:-6px;`)}>
                      <span data-rgexp="1" style={css(`font-family:'Newsreader',serif;font-size:44px;line-height:1;letter-spacing:-0.025em;font-variant-numeric:tabular-nums lining-nums;`)}>
                        {vm.ac.exp}
                      </span>
                      <span style={css(`font-size:15px;font-weight:600;color:var(--ink2);`)}>
                        {"DT"}
                      </span>
                    </span>
                    <div style={css(`display:flex;flex-direction:column;gap:5px;font-size:13px;`)}>
                      {vm.ac.comp.map((x, i6) => (
                        <Fragment key={i6}>
                          <div style={css(`display:flex;justify-content:space-between;gap:10px;color:var(--ink2);`)}>
                            <span>
                              {x.k}
                            </span>
                            <span style={css(`font-variant-numeric:tabular-nums;color:${x.color};`)}>
                              {x.v}
                            </span>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                  </>
                )}
                {vm.ac.masked && (
                  <>
                    <div style={css(`display:flex;align-items:center;gap:12px;padding:14px 16px;border-radius:18px;background:var(--sunken);`)}>
                      <svg width="20" height="20" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--ink2);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                      </svg>
                      <span style={css(`display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-size:14.5px;font-weight:600;letter-spacing:.2em;`)}>
                          {"••• •••"}
                        </span>
                        <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                          {"Montant réservé aux responsables"}
                        </span>
                      </span>
                    </div>
                  </>
                )}
                <div style={css(`flex:1;min-height:0;display:flex;flex-direction:column;box-shadow:0 -1px 0 var(--line);padding-top:12px;`)}>
                  <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);padding-bottom:6px;`)}>
                    {"Mouvements d’espèces"}
                  </span>
                  <div style={css(`flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;`)}>
                    {vm.ac.movs.map((v, i7) => (
                      <Fragment key={i7}>
                        <div data-rgmov={v.id} style={css(`display:flex;align-items:center;gap:12px;min-height:58px;box-shadow:0 1px 0 var(--line);`)}>
                          <span style={css(`width:34px;height:34px;border-radius:11px;flex:none;background:${v.bg};color:${v.color};display:grid;place-items:center;`)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d={v.icon} />
                            </svg>
                          </span>
                          <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;`)}>
                            <span style={css(`font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                              {v.reason}
                            </span>
                            <span style={css(`font-size:12px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                              {v.sub}
                            </span>
                          </span>
                          <span style={css(`font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;color:${v.color};`)}>
                            {v.amt}
                          </span>
                        </div>
                      </Fragment>
                    ))}
                    {vm.ac.noMovs && (
                      <>
                        <span style={css(`padding:14px 0;font-size:13.5px;color:var(--ink2);`)}>
                          {"Aucun mouvement depuis l’ouverture."}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
        {vm.rg.showFlow && (
          <>
            <div data-rgv="flow" style={css(`height:100%;border-radius:28px;background:var(--surface);display:flex;flex-direction:column;overflow:hidden;`)}>
              <div style={css(`flex:none;display:flex;align-items:center;gap:18px;padding:18px 22px 14px 28px;box-shadow:0 1px 0 var(--line);`)}>
                <div style={css(`display:flex;align-items:center;gap:6px;flex:1;min-width:0;`)}>
                  {vm.fw.steps.map((p, i8) => (
                    <Fragment key={i8}>
                      <div style={css(`display:flex;align-items:center;gap:6px;flex:1;min-width:0;`)}>
                        <span style={css(`width:30px;height:30px;border-radius:50%;flex:none;background:${p.bg};color:${p.color};display:grid;place-items:center;font-size:13px;font-weight:700;transition:background-color 320ms ease, color 320ms ease;`)}>
                          {p.mark}
                        </span>
                        <span style={css(`font-size:14px;font-weight:600;color:${p.tColor};white-space:nowrap;transition:color 320ms ease;`)}>
                          {p.name}
                        </span>
                        <span style={css(`flex:1;height:2px;border-radius:1px;background:var(--line);overflow:hidden;opacity:${p.lineOp};`)}>
                          <span style={css(`display:block;height:100%;width:${p.fill};background:var(--accent);transition:width 500ms cubic-bezier(.3,.9,.25,1);`)} />
                        </span>
                      </div>
                    </Fragment>
                  ))}
                </div>
                <button onClick={vm.rgFlowExit} aria-label={vm.fw.exitAria} style={css(`height:48px;padding:0 16px;border-radius:15px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;flex:none;opacity:${vm.fw.exitOp};`)} className="rgx-a3">
                  {vm.fw.exitLabel}
                </button>
              </div>
              <div ref={vm.rgStepRef} style={css(`flex:1;min-height:0;position:relative;overflow:hidden;`)}>
                {vm.fw.isReview && (
                  <>
                    <div data-rgstep="1" style={css(`position:absolute;inset:0;overflow-y:auto;padding:26px 32px;display:grid;grid-template-columns:minmax(0, 1fr) minmax(0, 1fr);gap:24px;align-content:start;`)}>
                      <div style={css(`display:flex;flex-direction:column;gap:6px;grid-column:span 2;`)}>
                        <span style={css(`font-family:'Newsreader',serif;font-size:34px;line-height:1.05;letter-spacing:-0.02em;`)}>
                          {vm.rv.title}
                        </span>
                        <span style={css(`font-size:14.5px;line-height:1.5;color:var(--ink2);max-width:760px;text-wrap:pretty;`)}>
                          {vm.rv.sub}
                        </span>
                      </div>
                      <div style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                        <span style={css(`display:flex;justify-content:space-between;font-size:15px;font-weight:600;`)}>
                          <span>
                            {"Commandes ouvertes"}
                          </span>
                          <span style={css(`color:var(--ink2);font-weight:500;`)}>
                            {vm.rv.openN}
                          </span>
                        </span>
                        {vm.rv.open.map((o, i9) => (
                          <Fragment key={i9}>
                            <div style={css(`display:flex;align-items:center;gap:12px;min-height:56px;padding:0 14px;border-radius:16px;background:var(--canvas);`)}>
                              <span style={css(`font-family:'Newsreader',serif;font-size:19px;font-variant-numeric:tabular-nums lining-nums;width:52px;`)}>
                                {o.no}
                              </span>
                              <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;`)}>
                                <span style={css(`font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                  {o.ctx}
                                </span>
                                <span style={css(`font-size:12px;color:${o.subColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                  {o.sub}
                                </span>
                              </span>
                              <span style={css(`font-size:14.5px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                                {o.total}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                        {vm.rv.noOpen && (
                          <>
                            <div style={css(`display:flex;align-items:center;gap:10px;padding:16px;border-radius:16px;background:var(--okSoft);color:var(--ok);font-size:14px;font-weight:600;`)}>
                              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
                                <path d="M5 12.5l4.5 4.5L19 7.5" />
                              </svg>
                              {"Aucune commande en attente"}
                            </div>
                          </>
                        )}
                      </div>
                      <div style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                        <span style={css(`display:flex;justify-content:space-between;font-size:15px;font-weight:600;`)}>
                          <span>
                            {"Paiements partiels"}
                          </span>
                          <span style={css(`color:var(--ink2);font-weight:500;`)}>
                            {vm.rv.partN}
                          </span>
                        </span>
                        {vm.rv.parts.map((o, i10) => (
                          <Fragment key={i10}>
                            <div style={css(`display:flex;align-items:center;gap:12px;min-height:56px;padding:0 14px;border-radius:16px;background:var(--accentSoft);color:var(--accentInk);`)}>
                              <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;`)}>
                                <span style={css(`font-size:14px;font-weight:600;`)}>
                                  {o.title}
                                </span>
                                <span style={css(`font-size:12px;`)}>
                                  {o.sub}
                                </span>
                              </span>
                              <span style={css(`font-size:14.5px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                                {o.amt}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                        {vm.rv.noParts && (
                          <>
                            <div style={css(`display:flex;align-items:center;gap:10px;padding:16px;border-radius:16px;background:var(--okSoft);color:var(--ok);font-size:14px;font-weight:600;`)}>
                              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
                                <path d="M5 12.5l4.5 4.5L19 7.5" />
                              </svg>
                              {"Aucun paiement en suspens"}
                            </div>
                          </>
                        )}
                        <span style={css(`font-size:12.5px;line-height:1.45;color:var(--ink2);padding:4px 2px;text-wrap:pretty;`)}>
                          {vm.rv.note}
                        </span>
                      </div>
                    </div>
                  </>
                )}
                {vm.fw.isCount && (
                  <>
                    <div data-rgstep="1" style={css(`position:absolute;inset:0;display:grid;grid-template-columns:var(--rg-count-cols, minmax(0, 1fr) 360px);gap:22px;padding:20px 26px 18px 28px;`)}>
                      <div style={css(`display:flex;flex-direction:column;gap:12px;min-height:0;`)}>
                        <div style={css(`display:flex;align-items:center;gap:14px;`)}>
                          <div style={css(`position:relative;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));width:320px;height:50px;padding:4px;border-radius:17px;background:var(--sunken);`)}>
                            <span style={css(`position:absolute;top:4px;bottom:4px;left:${vm.ct.thumb};width:calc((100% - 8px) / 2);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);transition:left 360ms cubic-bezier(.3,.9,.25,1);`)} />
                            <button onClick={vm.rgCountDenom} style={css(`position:relative;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:${vm.ct.dColor};`)}>
                              {"Par coupures"}
                            </button>
                            <button onClick={vm.rgCountManual} style={css(`position:relative;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:${vm.ct.mColor};`)}>
                              {"Montant total"}
                            </button>
                          </div>
                          <span style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink2);`)}>
                            <svg width="15" height="15" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M3 12s3.5-6.5 9-6.5S21 12 21 12s-3.5 6.5-9 6.5S3 12 3 12z" />
                              <path d="M4 4l16 16" />
                            </svg>
                            {"Comptage à l’aveugle · le montant attendu sera révélé ensuite"}
                          </span>
                        </div>
                        {vm.ct.isDenom && (
                          <>
                            <div style={css(`flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding:2px;`)}>
                              {vm.ct.groups.map((g, i11) => (
                                <Fragment key={i11}>
                                  <div style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                                    <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                                      {g.name}
                                    </span>
                                    <div style={css(`display:grid;grid-template-columns:repeat(var(--rg-denom-cols, ${g.cols}), minmax(0, 1fr));gap:8px;`)}>
                                      {g.items.map((d, i12) => (
                                        <Fragment key={i12}>
                                          <div role="button" tabIndex={0} onClick={d.sel} data-denom={d.k} style={css(`display:flex;flex-direction:column;gap:6px;padding:10px 10px 8px 14px;border-radius:18px;background:${d.bg};box-shadow:${d.ring};cursor:pointer;transition:background-color 180ms ease, box-shadow 180ms ease;`)}>
                                            <div style={css(`display:flex;align-items:baseline;justify-content:space-between;gap:6px;`)}>
                                              <span style={css(`font-size:16px;font-weight:700;font-variant-numeric:tabular-nums;`)}>
                                                {d.label}
                                              </span>
                                              <span style={css(`font-size:12px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                                                {d.sum}
                                              </span>
                                            </div>
                                            <div style={css(`display:flex;align-items:center;justify-content:space-between;`)}>
                                              <button onClick={d.dec} aria-label={d.decAria} style={css(`width:44px;height:44px;border-radius:13px;background:var(--surface);display:grid;place-items:center;opacity:${d.decOp};`)} className="rgx-a2">
                                                <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                                                  <path d="M5 12h14" />
                                                </svg>
                                              </button>
                                              <span data-dn={d.k} style={css(`font-family:'Newsreader',serif;font-size:28px;line-height:1;font-variant-numeric:tabular-nums lining-nums;color:${d.nColor};`)}>
                                                {d.n}
                                              </span>
                                              <button onClick={d.inc} aria-label={d.incAria} style={css(`width:44px;height:44px;border-radius:13px;background:var(--surface);display:grid;place-items:center;`)} className="rgx-a2">
                                                <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                                                  <path d="M12 5v14M5 12h14" />
                                                </svg>
                                              </button>
                                            </div>
                                          </div>
                                        </Fragment>
                                      ))}
                                    </div>
                                  </div>
                                </Fragment>
                              ))}
                            </div>
                          </>
                        )}
                        {vm.ct.isManual && (
                          <>
                            <div style={css(`flex:1;display:flex;flex-direction:column;justify-content:center;gap:10px;padding:0 6px;`)}>
                              <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;`)}>
                                {"Saisissez le total compté"}
                              </span>
                              <span style={css(`font-size:14px;line-height:1.5;color:var(--ink2);max-width:520px;text-wrap:pretty;`)}>
                                {"Utilisez le clavier pour indiquer le montant total des espèces présentes dans le tiroir, billets et pièces compris."}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                      <div style={css(`display:flex;flex-direction:column;gap:10px;min-height:0;`)}>
                        <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                          {vm.ct.padLabel}
                        </span>
                        <div data-rgentry="count" style={css(`height:80px;border-radius:22px;background:var(--sunken);display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 20px;`)}>
                          <span style={css(`font-family:'Newsreader',serif;font-size:42px;line-height:1;letter-spacing:-0.02em;font-variant-numeric:tabular-nums lining-nums;color:${vm.ct.padColor};`)}>
                            {vm.ct.padVal}
                          </span>
                          <span style={css(`font-size:14px;font-weight:600;color:var(--ink2);`)}>
                            {vm.ct.padUnit}
                          </span>
                        </div>
                        <div style={css(`flex:1;min-height:0;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));grid-auto-rows:minmax(0, 1fr);gap:8px;`)}>
                          {vm.rgKeysCount.map((k, i13) => (
                            <Fragment key={i13}>
                              <button onClick={k.tap} aria-label={k.aria} style={css(`border-radius:17px;background:var(--raised);box-shadow:var(--shTile);font-size:24px;font-weight:500;display:grid;place-items:center;font-variant-numeric:tabular-nums;opacity:${k.op};transition:transform 90ms ease;`)} className="rgx-a5">
                                {k.label}
                              </button>
                            </Fragment>
                          ))}
                        </div>
                        <div style={css(`display:flex;align-items:baseline;justify-content:space-between;padding:10px 4px 0;box-shadow:0 -1px 0 var(--line);`)}>
                          <span style={css(`font-size:14px;font-weight:600;`)}>
                            {"Total compté"}
                          </span>
                          <span style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                            <span data-rgtotal="1" style={css(`font-family:'Newsreader',serif;font-size:34px;line-height:1;letter-spacing:-0.02em;font-variant-numeric:tabular-nums lining-nums;`)}>
                              {vm.ct.total}
                            </span>
                            <span style={css(`font-size:13px;font-weight:600;color:var(--ink2);`)}>
                              {"DT"}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
                {vm.fw.isCompare && (
                  <>
                    <div data-rgstep="1" style={css(`position:absolute;inset:0;overflow-y:auto;padding:26px 32px;display:flex;flex-direction:column;gap:22px;`)}>
                      <div style={css(`display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:14px;`)}>
                        <div style={css(`display:flex;flex-direction:column;gap:6px;padding:20px 22px;border-radius:22px;background:var(--canvas);`)}>
                          <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                            {"Compté"}
                          </span>
                          <span style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                            <span data-cu={vm.cm.countedV} style={css(`font-family:'Newsreader',serif;font-size:44px;line-height:1;letter-spacing:-0.025em;font-variant-numeric:tabular-nums lining-nums;`)}>
                              {vm.cm.counted}
                            </span>
                            <span style={css(`font-size:14px;font-weight:600;color:var(--ink2);`)}>
                              {"DT"}
                            </span>
                          </span>
                        </div>
                        <div style={css(`display:flex;flex-direction:column;gap:6px;padding:20px 22px;border-radius:22px;background:var(--canvas);`)}>
                          <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                            {"Attendu"}
                          </span>
                          <span style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                            <span data-cu={vm.cm.expectedV} style={css(`font-family:'Newsreader',serif;font-size:44px;line-height:1;letter-spacing:-0.025em;font-variant-numeric:tabular-nums lining-nums;`)}>
                              {vm.cm.expected}
                            </span>
                            <span style={css(`font-size:14px;font-weight:600;color:var(--ink2);`)}>
                              {"DT"}
                            </span>
                          </span>
                        </div>
                        <div data-rgdiff="1" style={css(`display:flex;flex-direction:column;gap:6px;padding:20px 22px;border-radius:22px;background:${vm.cm.bg};color:${vm.cm.color};`)}>
                          <span style={css(`font-size:12.5px;font-weight:600;`)}>
                            {vm.cm.label}
                          </span>
                          <span style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                            <span style={css(`font-family:'Newsreader',serif;font-size:44px;line-height:1;letter-spacing:-0.025em;font-variant-numeric:tabular-nums lining-nums;`)}>
                              {vm.cm.diff}
                            </span>
                            <span style={css(`font-size:14px;font-weight:600;`)}>
                              {"DT"}
                            </span>
                          </span>
                        </div>
                      </div>
                      <div style={css(`display:flex;flex-direction:column;gap:5px;padding:0 4px;font-size:13.5px;`)}>
                        {vm.cm.comp.map((x, i14) => (
                          <Fragment key={i14}>
                            <div style={css(`display:flex;justify-content:space-between;gap:10px;color:var(--ink2);max-width:520px;`)}>
                              <span>
                                {x.k}
                              </span>
                              <span style={css(`font-variant-numeric:tabular-nums;color:${x.color};`)}>
                                {x.v}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                      {vm.cm.hasDiff && (
                        <>
                          <div style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                            <span style={css(`font-size:15px;font-weight:600;`)}>
                              {"Motif de l’écart "}
                              <span style={css(`font-weight:500;color:var(--ink2);`)}>
                                {"· obligatoire"}
                              </span>
                            </span>
                            <div data-rgreason="1" style={css(`display:flex;flex-wrap:wrap;gap:8px;`)}>
                              {vm.cm.reasons.map((r, i15) => (
                                <Fragment key={i15}>
                                  <button onClick={r.tap} aria-pressed={r.on} style={css(`height:48px;padding:0 16px;border-radius:24px;background:${r.bg};color:${r.color};box-shadow:${r.ring};display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:500;white-space:nowrap;transition:background-color 160ms ease, box-shadow 160ms ease;`)} className="rgx-a1">
                                    {r.label}
                                  </button>
                                </Fragment>
                              ))}
                            </div>
                            <input data-rgnote="1" value={vm.cm.note} onChange={vm.rgDiffNote} placeholder={vm.cm.notePh} aria-label="Précision sur l’écart" style={css(`width:100%;max-width:640px;height:56px;border-radius:17px;background:var(--sunken);padding:0 16px;font-size:15px;font-weight:500;`)} className="rgx-f4" />
                          </div>
                        </>
                      )}
                      {vm.cm.hasAuth && (
                        <>
                          <div style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:var(--accentSoft);color:var(--accentInk);font-size:13px;line-height:1.45;max-width:760px;`)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                            </svg>
                            <span style={css(`text-wrap:pretty;`)}>
                              {vm.cm.auth}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
                {vm.fw.isReport && (
                  <>
                    <div data-rgstep="1" style={css(`position:absolute;inset:0;display:grid;grid-template-columns:var(--rg-report-cols, minmax(0, 1fr) 400px);gap:24px;padding:22px 28px;`)}>
                      <div style={css(`display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:12px;padding-left:20px;`)}>
                        <span data-rgok="1" style={css(`width:96px;height:96px;border-radius:50%;background:var(--okSoft);color:var(--ok);display:grid;place-items:center;`)}>
                          <svg width="42" height="42" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path data-rgck="1" d="M5 12.5l4.5 4.5L19 7.5" style={css(`stroke-dasharray:24;stroke-dashoffset:0;`)} />
                          </svg>
                        </span>
                        <span style={css(`font-family:'Newsreader',serif;font-size:44px;line-height:1.05;letter-spacing:-0.025em;margin-top:8px;`)}>
                          {"Caisse clôturée"}
                        </span>
                        <span style={css(`font-size:15px;line-height:1.5;color:var(--ink2);max-width:500px;text-wrap:pretty;`)}>
                          {vm.rp2.sub}
                        </span>
                        {vm.rp2.prErr && (
                          <>
                            <div data-rgprerr="1" style={css(`display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:16px;background:var(--dangerSoft);color:var(--dangerInk);font-size:13px;line-height:1.45;max-width:520px;`)}>
                              <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                                <path d="M12 3.5l9 16H3z" />
                                <path d="M12 10v4M12 17h.01" />
                              </svg>
                              <span style={css(`text-wrap:pretty;`)}>
                                {vm.rp2.prMsg}
                              </span>
                            </div>
                          </>
                        )}
                        <div style={css(`display:flex;gap:10px;margin-top:16px;width:100%;max-width:540px;`)}>
                          <button onClick={vm.rgReportPrint} style={css(`flex:1;height:64px;border-radius:20px;background:${vm.rp2.prBg};color:${vm.rp2.prColor};display:flex;align-items:center;justify-content:center;gap:9px;font-size:15px;font-weight:600;white-space:nowrap;`)} className="rgx-a0">
                            {vm.rp2.prSpin && (
                              <>
                                <span style={css(`width:16px;height:16px;border-radius:50%;flex:none;border:2px solid currentColor;border-right-color:transparent;animation:dyspin .8s linear infinite;`)} />
                              </>
                            )}
                            {vm.rp2.prLabel}
                            {" "}
                          </button>
                          <button onClick={vm.rgToMenu} style={css(`flex:1;height:64px;border-radius:20px;background:var(--sunken);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="rgx-a0">
                            {"Menu principal"}
                          </button>
                          <button onClick={vm.rgToOpen} style={css(`flex:1.2;height:64px;border-radius:20px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;white-space:nowrap;`)} className="rgx-a0">
                            {"Nouvelle session"}
                          </button>
                        </div>
                      </div>
                      <div style={css(`min-height:0;overflow-y:auto;padding:4px 6px 14px;`)}>
                        <div data-ztk="1" style={css(`display:flex;flex-direction:column;filter:drop-shadow(0 14px 22px rgba(60,35,10,0.16));`)}>
                          <div style={css(`position:relative;border-radius:8px 8px 0 0;background:var(--raised);padding:20px 20px 16px;display:flex;flex-direction:column;`)}>
                            {vm.zr.dup && (
                              <>
                                <span style={css(`position:absolute;top:14px;right:12px;padding:3px 8px;border-radius:6px;box-shadow:inset 0 0 0 1.5px var(--accentInk);color:var(--accentInk);font-size:10px;font-weight:700;letter-spacing:.14em;transform:rotate(6deg);`)}>
                                  {"DUPLICATA"}
                                </span>
                              </>
                            )}
                            <div style={css(`display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center;`)}>
                              <span style={css(`font-family:'Newsreader',serif;font-size:21px;line-height:1.1;`)}>
                                {vm.zr.biz}
                              </span>
                              <span style={css(`font-size:11px;line-height:1.35;color:var(--ink2);`)}>
                                {vm.zr.addr}
                              </span>
                              <span style={css(`margin-top:6px;font-size:10.5px;font-weight:700;letter-spacing:.14em;color:var(--ink2);`)}>
                                {vm.zr.doc}
                              </span>
                            </div>
                            {vm.zr.secs.map((z, i16) => (
                              <Fragment key={i16}>
                                <div style={css(`display:flex;flex-direction:column;gap:4px;`)}>
                                  <span style={css(`margin:12px 0 8px;border-top:1.5px dashed var(--line);`)} />
                                  <span style={css(`font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);padding-bottom:2px;`)}>
                                    {z.t}
                                  </span>
                                  {z.rows.map((w, i17) => (
                                    <Fragment key={i17}>
                                      <div style={css(`display:flex;justify-content:space-between;gap:10px;font-size:12px;`)}>
                                        <span style={css(`color:var(--ink2);min-width:0;`)}>
                                          {w.k}
                                        </span>
                                        <span style={css(`font-variant-numeric:tabular-nums;text-align:right;font-weight:${w.fw};color:${w.color};`)}>
                                          {w.v}
                                        </span>
                                      </div>
                                    </Fragment>
                                  ))}
                                </div>
                              </Fragment>
                            ))}
                          </div>
                          <span style={css(`height:10px;background:var(--raised);-webkit-mask-image:radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px);-webkit-mask-size:12px 10px;mask-image:radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px);mask-size:12px 10px;`)} />
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
              {vm.fw.hasFoot && (
                <>
                  <div style={css(`flex:none;display:flex;align-items:center;gap:10px;padding:12px 16px 16px 28px;box-shadow:0 -1px 0 var(--line);`)}>
                    <span style={css(`flex:1;min-width:0;font-size:13px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.fw.hint}
                    </span>
                    {vm.fw.hasBack && (
                      <>
                        <button onClick={vm.rgBack} style={css(`height:62px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="rgx-a0">
                          {vm.fw.backLabel}
                        </button>
                      </>
                    )}
                    <button data-rgnext="1" onClick={vm.rgNext} style={css(`min-width:300px;height:62px;padding:0 24px;border-radius:19px;background:${vm.fw.nextBg};color:${vm.fw.nextColor};box-shadow:${vm.fw.nextSh};display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:16px;font-weight:600;white-space:nowrap;transition:background-color 220ms ease, color 220ms ease;`)} className="rgx-a6">
                      <span style={css(`display:flex;align-items:center;gap:8px;`)}>
                        {vm.fw.nextLock && (
                          <>
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                            </svg>
                          </>
                        )}
                        {vm.fw.next}
                      </span>
                      <span style={css(`font-variant-numeric:tabular-nums;`)}>
                        {vm.fw.nextAmt}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
        {vm.rg.showHist && (
          <>
            <div data-rgv="hist" style={css(`height:100%;display:flex;flex-direction:column;gap:12px;`)}>
              <div style={css(`position:relative;z-index:6;flex:none;display:flex;align-items:center;gap:8px;`)}>
                <label style={css(`position:relative;display:flex;align-items:center;width:320px;height:52px;border-radius:18px;background:var(--sunken);flex:none;`)}>
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`position:absolute;left:16px;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;`)}>
                    <path d="M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM15.5 15.5L20 20" />
                  </svg>
                  <input value={vm.hs.q} onChange={vm.rgHQ} placeholder="N° de session, opérateur…" aria-label="Rechercher une session" style={css(`width:100%;height:52px;padding:0 16px 0 46px;font-size:15px;font-weight:500;background:transparent;`)} />
                </label>
                <span style={css(`flex:1;`)} />
                {vm.hs.chips.map((c, i18) => (
                  <Fragment key={i18}>
                    <div style={css(`position:relative;flex:none;`)}>
                      <button onClick={c.tap} aria-expanded={c.open} style={css(`height:52px;padding:0 14px 0 16px;border-radius:17px;background:${c.bg};color:${c.color};box-shadow:${c.ring};display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="rgx-a3">
                        {c.label}
                        <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;transform:rotate(${c.rot});transition:transform 260ms ease;`)}>
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                      </button>
                      {c.open && (
                        <>
                          <div data-rgpop="1" style={css(`position:absolute;top:60px;right:0;min-width:220px;padding:6px;border-radius:20px;background:var(--raised);box-shadow:var(--shSheet);display:flex;flex-direction:column;gap:2px;`)}>
                            {c.opts.map((o, i19) => (
                              <Fragment key={i19}>
                                <button onClick={o.tap} style={css(`height:50px;padding:0 12px 0 14px;border-radius:14px;display:flex;align-items:center;gap:10px;font-size:14.5px;font-weight:${o.fw};background:${o.bg};text-align:left;white-space:nowrap;`)} className="rgx-a7">
                                  <span style={css(`flex:1;`)}>
                                    {o.label}
                                  </span>
                                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--accent);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;opacity:${o.ck};`)}>
                                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                                  </svg>
                                </button>
                              </Fragment>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </Fragment>
                ))}
              </div>
              {vm.hs.popOpen && (
                <>
                  <div onClick={vm.rgHPopClose} style={css(`position:absolute;inset:0;z-index:5;`)} />
                </>
              )}
              <div style={css(`flex:none;display:grid;grid-template-columns:120px minmax(0, 1fr) 190px 150px 150px 16px;gap:14px;padding:0 16px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                <span>
                  {"Session"}
                </span>
                <span>
                  {"Terminal · opérateurs"}
                </span>
                <span>
                  {"Période"}
                </span>
                <span style={css(`text-align:right;`)}>
                  {"Ventes"}
                </span>
                <span style={css(`text-align:right;`)}>
                  {"Écart"}
                </span>
                <span />
              </div>
              <div ref={vm.rgHListRef} style={css(`flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:4px;`)}>
                {vm.hs.rows.map((r, i20) => (
                  <Fragment key={i20}>
                    <div role="button" tabIndex={0} data-rghrow={r.id} onClick={r.open} aria-label={r.aria} style={css(`flex:none;display:grid;grid-template-columns:120px minmax(0, 1fr) 190px 150px 150px 16px;gap:14px;align-items:center;min-height:72px;padding:8px 16px;border-radius:20px;background:${r.bg};cursor:pointer;transition:background-color 220ms ease;`)} className="rgx-a7">
                      <span style={css(`display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-family:'Newsreader',serif;font-size:21px;line-height:1.05;font-variant-numeric:tabular-nums lining-nums;`)}>
                          {r.code}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink2);`)}>
                          {r.day}
                        </span>
                      </span>
                      <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                        <span style={css(`font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {r.term}
                        </span>
                        <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {r.ops}
                        </span>
                      </span>
                      <span style={css(`font-size:13.5px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                        {r.period}
                      </span>
                      <span style={css(`text-align:right;font-size:15.5px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                        {r.sales}
                      </span>
                      <span style={css(`justify-self:end;display:flex;align-items:center;height:28px;padding:0 10px;border-radius:9px;background:${r.dBg};color:${r.dColor};font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;`)}>
                        {r.diff}
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" style={css(`justify-self:end;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </div>
                  </Fragment>
                ))}
                {vm.hs.empty && (
                  <>
                    <div style={css(`flex:1;min-height:220px;display:grid;place-items:center;`)}>
                      <span style={css(`font-family:'Newsreader',serif;font-size:28px;`)}>
                        {"Aucune session trouvée"}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      <div style={css(`position:absolute;inset:0;z-index:20;pointer-events:${vm.mv.pe};visibility:${vm.mv.vis};`)}>
        <div onClick={vm.rgMovClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.mv.scrim};transition:opacity 260ms ease;`)} />
        <aside ref={vm.rgMovRef} role="dialog" aria-label={vm.mv.title} style={css(`position:absolute;top:10px;right:10px;bottom:10px;width:480px;border-radius:26px;background:var(--surface);box-shadow:var(--shSheet);display:flex;flex-direction:column;overflow:hidden;`)}>
          <div data-mvs="h" style={css(`flex:none;display:flex;align-items:flex-start;gap:12px;padding:20px 14px 12px 22px;`)}>
            <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                {"Mouvement d’espèces"}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:32px;line-height:1.05;letter-spacing:-0.015em;`)}>
                {vm.mv.title}
              </span>
            </div>
            <button onClick={vm.rgMovClose} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="rgx-a8">
              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div style={css(`flex:1;min-height:0;overflow-y:auto;padding:4px 22px 18px;display:flex;flex-direction:column;gap:16px;`)}>
            <div data-mvs="1" style={css(`position:relative;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));height:52px;padding:4px;border-radius:17px;background:var(--sunken);`)}>
              <span style={css(`position:absolute;top:4px;bottom:4px;left:${vm.mv.thumb};width:calc((100% - 8px) / 2);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);transition:left 360ms cubic-bezier(.3,.9,.25,1);`)} />
              <button onClick={vm.rgMovKindIn} style={css(`position:relative;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:${vm.mv.inColor};`)}>
                {"Entrée"}
              </button>
              <button onClick={vm.rgMovKindOut} style={css(`position:relative;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:${vm.mv.outColor};`)}>
                {"Sortie"}
              </button>
            </div>
            <div data-mvs="2" style={css(`display:flex;flex-direction:column;gap:8px;`)}>
              <div data-mventry="1" style={css(`height:78px;border-radius:20px;background:var(--sunken);box-shadow:${vm.mv.ring};display:flex;align-items:center;justify-content:flex-end;gap:7px;padding:0 20px;transition:box-shadow 200ms ease;`)}>
                <span style={css(`font-family:'Newsreader',serif;font-size:42px;line-height:1;letter-spacing:-0.02em;font-variant-numeric:tabular-nums lining-nums;color:${vm.mv.color};`)}>
                  {vm.mv.entry}
                </span>
                <span style={css(`font-size:15px;font-weight:600;color:var(--ink2);`)}>
                  {"DT"}
                </span>
              </div>
              <div style={css(`display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:6px;`)}>
                {vm.rgKeysMov.map((k, i21) => (
                  <Fragment key={i21}>
                    <button onClick={k.tap} aria-label={k.aria} style={css(`height:52px;border-radius:15px;background:var(--raised);box-shadow:var(--shTile);font-size:21px;font-weight:500;display:grid;place-items:center;font-variant-numeric:tabular-nums;`)} className="rgx-a9">
                      {k.label}
                    </button>
                  </Fragment>
                ))}
              </div>
            </div>
            <div data-mvs="3" style={css(`display:flex;flex-direction:column;gap:8px;`)}>
              <span style={css(`font-size:14px;font-weight:600;`)}>
                {"Motif "}
                <span style={css(`font-weight:500;color:var(--ink2);`)}>
                  {"· obligatoire"}
                </span>
              </span>
              <div data-mvreason="1" style={css(`display:flex;flex-wrap:wrap;gap:6px;`)}>
                {vm.mv.reasons.map((r, i22) => (
                  <Fragment key={i22}>
                    <button onClick={r.tap} aria-pressed={r.on} style={css(`height:44px;padding:0 15px;border-radius:22px;background:${r.bg};color:${r.color};box-shadow:${r.ring};display:flex;align-items:center;justify-content:center;font-size:13.5px;font-weight:500;white-space:nowrap;`)} className="rgx-a1">
                      {r.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              <input data-mvnote="1" value={vm.mv.note} onChange={vm.rgMovNote} placeholder={vm.mv.notePh} aria-label="Précision" style={css(`width:100%;height:54px;border-radius:16px;background:var(--sunken);padding:0 16px;font-size:14.5px;font-weight:500;`)} className="rgx-f4" />
            </div>
            {vm.mv.hasMsg && (
              <>
                <div style={css(`display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:16px;background:${vm.mv.msgBg};color:${vm.mv.msgColor};font-size:13px;line-height:1.45;`)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d={vm.mv.msgIcon} />
                  </svg>
                  <span style={css(`text-wrap:pretty;`)}>
                    {vm.mv.msg}
                  </span>
                </div>
              </>
            )}
          </div>
          <div style={css(`flex:none;display:flex;gap:10px;padding:12px 14px 14px;box-shadow:0 -1px 0 var(--line);`)}>
            <button onClick={vm.rgMovClose} style={css(`height:60px;padding:0 22px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;display:flex;align-items:center;justify-content:center;`)} className="rgx-a0">
              {"Annuler"}
            </button>
            <button data-mvok="1" onClick={vm.rgMovSave} style={css(`flex:1;height:60px;border-radius:19px;background:${vm.mv.okBg};color:${vm.mv.okColor};box-shadow:${vm.mv.okSh};display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 20px;font-size:15.5px;font-weight:600;white-space:nowrap;`)} className="rgx-a6">
              <span style={css(`display:flex;align-items:center;gap:8px;`)}>
                {vm.mv.lock && (
                  <>
                    <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                    </svg>
                  </>
                )}
                {vm.mv.ok}
              </span>
              <span style={css(`font-variant-numeric:tabular-nums;`)}>
                {vm.mv.okAmt}
              </span>
            </button>
          </div>
        </aside>
      </div>
      <div style={css(`position:absolute;inset:0;z-index:20;pointer-events:${vm.hd.pe};visibility:${vm.hd.vis};`)}>
        <div onClick={vm.rgHClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.hd.scrim};transition:opacity 260ms ease;`)} />
        <aside ref={vm.rgHDrRef} role="dialog" aria-label={vm.hd.title} style={css(`position:absolute;top:10px;right:10px;bottom:10px;width:460px;border-radius:26px;background:var(--surface);box-shadow:var(--shSheet);display:flex;flex-direction:column;overflow:hidden;`)}>
          <div data-hds="h" style={css(`flex:none;display:flex;align-items:flex-start;gap:12px;padding:20px 14px 12px 22px;`)}>
            <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                {vm.hd.kicker}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:32px;line-height:1.05;letter-spacing:-0.015em;`)}>
                {vm.hd.title}
              </span>
            </div>
            <button onClick={vm.rgHClose} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="rgx-a8">
              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div style={css(`flex:1;min-height:0;overflow-y:auto;padding:4px 30px 20px;`)}>
            {vm.hd.isOpen && (
              <>
                <div style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;margin-bottom:14px;border-radius:17px;background:var(--okSoft);color:var(--ok);font-size:13px;line-height:1.45;`)}>
                  <span style={css(`width:8px;height:8px;margin-top:5px;border-radius:50%;background:currentColor;flex:none;`)} />
                  <span>
                    {vm.hd.openMsg}
                  </span>
                </div>
              </>
            )}
            <div data-hds="1">
              <div data-ztk="1" style={css(`display:flex;flex-direction:column;filter:drop-shadow(0 14px 22px rgba(60,35,10,0.16));`)}>
                <div style={css(`position:relative;border-radius:8px 8px 0 0;background:var(--raised);padding:20px 20px 16px;display:flex;flex-direction:column;`)}>
                  {vm.hz.dup && (
                    <>
                      <span style={css(`position:absolute;top:14px;right:12px;padding:3px 8px;border-radius:6px;box-shadow:inset 0 0 0 1.5px var(--accentInk);color:var(--accentInk);font-size:10px;font-weight:700;letter-spacing:.14em;transform:rotate(6deg);`)}>
                        {"DUPLICATA"}
                      </span>
                    </>
                  )}
                  <div style={css(`display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:21px;line-height:1.1;`)}>
                      {vm.hz.biz}
                    </span>
                    <span style={css(`font-size:11px;line-height:1.35;color:var(--ink2);`)}>
                      {vm.hz.addr}
                    </span>
                    <span style={css(`margin-top:6px;font-size:10.5px;font-weight:700;letter-spacing:.14em;color:var(--ink2);`)}>
                      {vm.hz.doc}
                    </span>
                  </div>
                  {vm.hz.secs.map((z, i23) => (
                    <Fragment key={i23}>
                      <div style={css(`display:flex;flex-direction:column;gap:4px;`)}>
                        <span style={css(`margin:12px 0 8px;border-top:1.5px dashed var(--line);`)} />
                        <span style={css(`font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);padding-bottom:2px;`)}>
                          {z.t}
                        </span>
                        {z.rows.map((w, i24) => (
                          <Fragment key={i24}>
                            <div style={css(`display:flex;justify-content:space-between;gap:10px;font-size:12px;`)}>
                              <span style={css(`color:var(--ink2);min-width:0;`)}>
                                {w.k}
                              </span>
                              <span style={css(`font-variant-numeric:tabular-nums;text-align:right;font-weight:${w.fw};color:${w.color};`)}>
                                {w.v}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                    </Fragment>
                  ))}
                </div>
                <span style={css(`height:10px;background:var(--raised);-webkit-mask-image:radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px);-webkit-mask-size:12px 10px;mask-image:radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px);mask-size:12px 10px;`)} />
              </div>
            </div>
          </div>
          <div style={css(`flex:none;display:flex;gap:10px;padding:12px 14px 14px;box-shadow:0 -1px 0 var(--line);`)}>
            {vm.hd.prErr && (
              <>
                <span style={css(`flex:1;min-width:0;font-size:12.5px;line-height:1.4;color:var(--dangerInk);align-self:center;text-wrap:pretty;`)}>
                  {vm.hd.prMsg}
                </span>
              </>
            )}
            <button onClick={vm.rgHPrint} style={css(`flex:1;height:60px;border-radius:19px;background:${vm.hd.prBg};color:${vm.hd.prColor};display:flex;align-items:center;justify-content:center;gap:9px;font-size:15.5px;font-weight:600;white-space:nowrap;opacity:${vm.hd.prOp};`)} className="rgx-a6">
              {vm.hd.prSpin && (
                <>
                  <span style={css(`width:16px;height:16px;border-radius:50%;flex:none;border:2px solid currentColor;border-right-color:transparent;animation:dyspin .8s linear infinite;`)} />
                </>
              )}
              {vm.hd.prLabel}
              {" "}
            </button>
          </div>
        </aside>
      </div>
      <div style={css(`position:absolute;inset:0;z-index:30;pointer-events:${vm.rc.pe};visibility:${vm.rc.vis};`)}>
        <div onClick={vm.rgCfNo} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.rc.scrim};transition:opacity 260ms ease;`)} />
        <div ref={vm.rgCfRef} role="alertdialog" aria-label={vm.rc.title} style={css(`position:absolute;left:50%;top:50%;width:580px;margin-left:-290px;transform:translateY(-50%);border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:26px 26px 20px;display:flex;flex-direction:column;gap:16px;`)}>
          <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--accentInk);`)}>
            {"Confirmation"}
          </span>
          <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;text-wrap:pretty;`)}>
            {vm.rc.title}
          </span>
          <div style={css(`display:flex;flex-direction:column;padding:0 2px;`)}>
            {vm.rc.rows.map((x, i25) => (
              <Fragment key={i25}>
                <div style={css(`display:flex;justify-content:space-between;gap:12px;min-height:42px;align-items:center;box-shadow:0 1px 0 var(--line);font-size:14px;`)}>
                  <span style={css(`color:var(--ink2);`)}>
                    {x.k}
                  </span>
                  <span style={css(`font-weight:600;font-variant-numeric:tabular-nums;color:${x.color};`)}>
                    {x.v}
                  </span>
                </div>
              </Fragment>
            ))}
          </div>
          <span style={css(`font-size:13.5px;line-height:1.5;color:var(--ink2);text-wrap:pretty;`)}>
            {vm.rc.body}
          </span>
          <div style={css(`display:flex;gap:10px;margin-top:4px;`)}>
            <button onClick={vm.rgCfNo} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;display:flex;align-items:center;justify-content:center;`)} className="rgx-a0">
              {"Revenir"}
            </button>
            <button data-rgcfok="1" onClick={vm.rgCfYes} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;justify-content:center;gap:8px;font-size:15.5px;font-weight:600;white-space:nowrap;opacity:${vm.rc.okOp};`)} className="rgx-a6">
              {vm.rc.lock && (
                <>
                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                  </svg>
                </>
              )}
              {vm.rc.ok}
              {" "}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
