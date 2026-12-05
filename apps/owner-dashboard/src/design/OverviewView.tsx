// Phase 2.4H: source = the approved Owner Dashboard design (Vue d’ensemble + transaction/alert drawer), extracted to overview.design.html; fixed 7 % VAT line removed (no tax configuration).
// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { OverviewVM } from './overviewVm';

export const OverviewViewCss = `.dov-h0:hover { background:var(--hover) !important; }
.dov-h1:hover { background:{{ r.hover }} !important; }`;

export function OverviewView({ vm }: { vm: OverviewVM }) {
  return (
    <div style={css(`display:contents`)}>
      <div style={css(`display:flex;flex-direction:column;gap:${vm.ui.gap}px`)}>
        <section style={css(`display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:24px`)}>
          <div style={css(`min-width:0;flex:1 1 420px`)}>
            <div style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
              {vm.head.eyebrow}
            </div>
            <h1 style={css(`margin:12px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:${vm.ui.h1}px;line-height:1;letter-spacing:-.015em`)}>
              {vm.head.greet}
              {", "}
              <em style={css(`font-style:italic`)}>
                {vm.head.first}
                {"."}
              </em>
            </h1>
            <p style={css(`margin:14px 0 0;max-width:640px;font-size:15px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
              {vm.head.sub}
            </p>
          </div>
          <div style={css(`display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:100%`)}>
            <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);gap:2px;overflow-x:auto;max-width:100%`)}>
              {vm.periods.map((pr, i0) => (
                <Fragment key={i0}>
                  <button onClick={pr.pick} style={css(`height:34px;padding:0 16px;border-radius:10px;font-size:13px;font-weight:${pr.fw};white-space:nowrap;background:${pr.bg};color:${pr.color};box-shadow:${pr.shadow};transition:background .25s,color .25s,box-shadow .25s`)}>
                    {pr.label}
                  </button>
                </Fragment>
              ))}
            </div>
            <div data-pop="custom" style={css(`position:relative`)}>
              <button onClick={vm.toggleCustom} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:${vm.customBtn.bg};border:1px solid ${vm.customBtn.border};color:${vm.customBtn.color};font-size:13px;font-weight:500;white-space:nowrap;transition:background .25s`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                  {"calendar_month"}
                </span>
                {vm.customBtn.label}
                {" "}
              </button>
              <div style={css(`position:absolute;top:calc(100% + 8px);right:0;width:320px;max-width:calc(100vw - 32px);z-index:25;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:20px;opacity:${vm.p.custom.op};transform:${vm.p.custom.tf};pointer-events:${vm.p.custom.pe};transform-origin:top right;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                <div style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1.1`)}>
                  {"Période personnalisée"}
                </div>
                <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:4px`)}>
                  {"Historique détaillé : 90 derniers jours"}
                </div>
                <div style={css(`display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px`)}>
                  <label style={css(`display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--ink-3)`)}>
                    {"Du"}
                    <input type="date" value={vm.cDraftFrom} min="2026-09-01" max="2026-11-30" onChange={vm.setDraftFrom} style={css(`height:40px;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);padding:0 10px;font-size:13px`)} />
                  </label>
                  <label style={css(`display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--ink-3)`)}>
                    {"Au"}
                    <input type="date" value={vm.cDraftTo} min="2026-09-01" max="2026-11-30" onChange={vm.setDraftTo} style={css(`height:40px;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);padding:0 10px;font-size:13px`)} />
                  </label>
                </div>
                <div style={css(`font-size:12px;color:${vm.customErrColor};margin-top:10px;min-height:16px`)}>
                  {vm.customMsg}
                </div>
                <div style={css(`display:flex;gap:8px;margin-top:10px`)}>
                  <button onClick={vm.closePop} style={css(`flex:1;height:40px;border-radius:12px;border:1px solid var(--line-2);font-size:13px;font-weight:500`)}>
                    {"Annuler"}
                  </button>
                  <button onClick={vm.applyCustom} style={css(`flex:1;height:40px;border-radius:12px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600;opacity:${vm.customOk}`)}>
                    {"Appliquer"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
        {vm.stale.show && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;border:1px dashed var(--line-2);font-size:13px;color:var(--ink-2);flex-wrap:wrap;animation:rise .5s ease both`)}>
              <span style={css(`width:30px;height:16px;border-radius:4px;flex:none;background:repeating-linear-gradient(135deg,var(--warn) 0 2px,transparent 2px 5px)`)} />
              <span style={css(`flex:1;min-width:220px;line-height:1.5`)}>
                <span style={css(`font-weight:600;color:var(--ink)`)}>
                  {vm.stale.title}
                </span>
                {" "}
                {vm.stale.body}
              </span>
              <button onClick={vm.stale.open} style={css(`white-space:nowrap;height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="dov-h0">
                {"Voir le détail"}
              </button>
            </div>
          </>
        )}
        {vm.errorBanner && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:14px 16px;border-radius:16px;background:var(--neg-soft);color:var(--ink);font-size:13.5px;flex-wrap:wrap`)}>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--neg)`)}>
                {"error"}
              </span>
              <span style={css(`flex:1;min-width:220px`)}>
                <span style={css(`font-weight:600`)}>
                  {"Données indisponibles."}
                </span>
                {" Le service d’analyse ne répond pas. Les ventes restent enregistrées sur les caisses."}
              </span>
              <button onClick={vm.retry} style={css(`height:34px;padding:0 16px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:6px`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1;animation:${vm.retrySpin}`)}>
                  {"refresh"}
                </span>
                {"Réessayer"}
              </button>
            </div>
          </>
        )}
        <section style={css(`display:flex;flex-direction:column;gap:22px`)}>
          <div style={css(`display:flex;flex-wrap:wrap;row-gap:28px`)}>
            <div style={css(`flex:1.6 1 440px;min-width:0;padding-right:${vm.ui.heroPr}`)}>
              <div style={css(`display:flex;align-items:center;gap:10px;font-size:13px;color:var(--ink-2);font-weight:500`)}>
                {"Chiffre d’affaires"}
                <span style={css(`font-size:11.5px;padding:3px 9px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:600`)}>
                  {vm.periodChip}
                </span>
              </div>
              {vm.loading && (
                <>
                  <div style={css(`margin-top:14px;width:70%;height:${vm.ui.heroSk}px;border-radius:16px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                  <div style={css(`margin-top:18px;width:44%;height:14px;border-radius:7px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                </>
              )}
              {vm.ready && (
                <>
                  <div style={css(`display:flex;align-items:baseline;gap:12px;margin-top:8px;flex-wrap:wrap`)}>
                    <span style={css(`font-family:'Instrument Serif',serif;font-size:${vm.ui.heroSize}px;line-height:.95;letter-spacing:-.025em;font-variant-numeric:tabular-nums`)}>
                      {vm.kpi.net}
                    </span>
                    <span style={css(`font-size:16px;font-weight:600;color:var(--ink-2);letter-spacing:.03em`)}>
                      {"DT"}
                    </span>
                  </div>
                  <div style={css(`display:flex;align-items:center;gap:10px;margin-top:16px;flex-wrap:wrap;font-size:13px`)}>
                    <span style={css(`display:inline-flex;align-items:center;gap:3px;height:24px;padding:0 9px 0 6px;border-radius:999px;background:${vm.kpi.netD.bg};color:${vm.kpi.netD.c};font-weight:600;font-size:12.5px;font-variant-numeric:tabular-nums`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:15px;line-height:1`)}>
                        {vm.kpi.netD.icon}
                      </span>
                      {vm.kpi.netD.txt}
                    </span>
                    <span style={css(`color:var(--ink-3)`)}>
                      {vm.kpi.cmp}
                      {" · "}
                      {vm.kpi.netPrev}
                      {" DT"}
                    </span>
                  </div>
                </>
              )}
            </div>
            {vm.kpi.side.map((k, i1) => (
              <Fragment key={i1}>
                <div style={css(`flex:1 1 200px;min-width:0;padding:${vm.ui.kpiPad};border-left:${vm.ui.kpiBL};display:flex;flex-direction:column`)}>
                  <div style={css(`font-size:13px;color:var(--ink-2);font-weight:500`)}>
                    {k.label}
                  </div>
                  {vm.loading && (
                    <>
                      <div style={css(`margin-top:14px;width:60%;height:46px;border-radius:12px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                    </>
                  )}
                  {vm.ready && (
                    <>
                      <div style={css(`display:flex;align-items:baseline;gap:8px;margin-top:10px`)}>
                        <span style={css(`font-family:'Instrument Serif',serif;font-size:${vm.ui.kpiSize}px;line-height:1;letter-spacing:-.015em;font-variant-numeric:tabular-nums`)}>
                          {k.val}
                        </span>
                        <span style={css(`font-size:13px;font-weight:600;color:var(--ink-2)`)}>
                          {k.unit}
                        </span>
                      </div>
                      <div style={css(`display:flex;align-items:center;gap:8px;margin-top:auto;padding-top:14px;flex-wrap:wrap;font-size:12.5px`)}>
                        <span style={css(`display:inline-flex;align-items:center;gap:2px;color:${k.d.c};font-weight:600;font-variant-numeric:tabular-nums`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:15px;line-height:1`)}>
                            {k.d.icon}
                          </span>
                          {k.d.txt}
                        </span>
                        <span style={css(`color:var(--ink-3);white-space:nowrap`)}>
                          {k.prev}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </Fragment>
            ))}
          </div>
          <button onClick={vm.toggleOvDetail} style={css(`align-self:flex-start;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;font-size:12.5px;font-weight:500;color:var(--accent)`)}>
            {vm.detailBtn.label}
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;transform:rotate(${vm.detailBtn.rot}deg);transition:transform .35s cubic-bezier(.3,1.4,.5,1)`)}>
              {"expand_more"}
            </span>
          </button>
          {vm.ovDetail && (
            <>
              <div style={css(`display:flex;flex-direction:column;gap:20px;animation:rise .45s cubic-bezier(.22,1,.36,1) both`)}>
                <div style={css(`display:flex;flex-wrap:wrap;gap:8px 28px;align-items:center;padding:14px 20px;border-radius:16px;background:var(--surface);border:1px solid var(--line);font-size:13px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                  <span style={css(`white-space:nowrap`)}>
                    {"Avant remises "}
                    <span style={css(`color:var(--ink);font-weight:600;margin-left:4px`)}>
                      {vm.kpi.gross}
                    </span>
                  </span>
                  <span style={css(`white-space:nowrap`)}>
                    {"Remises "}
                    <span style={css(`color:var(--ink);font-weight:600;margin-left:4px`)}>
                      {"− "}
                      {vm.kpi.disc}
                    </span>
                  </span>
                  <span style={css(`white-space:nowrap`)}>
                    {"Remboursements "}
                    <span style={css(`color:var(--ink);font-weight:600;margin-left:4px`)}>
                      {"− "}
                      {vm.kpi.ref}
                    </span>
                  </span>
                  <span style={css(`white-space:nowrap`)}>
                    {"= Chiffre d’affaires "}
                    <span style={css(`color:var(--ink);font-weight:600;margin-left:4px`)}>
                      {vm.kpi.netFinal}
                      {" DT"}
                    </span>
                  </span>
                </div>
                <section style={css(`flex:1 1 340px;min-width:0;background:var(--surface);border-radius:24px;padding:${vm.ui.pp};display:flex;flex-direction:column`)}>
                  <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
                    {"Modes de paiement"}
                  </h2>
                  <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:5px`)}>
                    {vm.pay.sub}
                  </div>
                  {vm.loading && (
                    <>
                      <div style={css(`margin-top:28px;height:14px;border-radius:7px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                    </>
                  )}
                  {vm.pOk && (
                    <>
                      <div style={css(`display:flex;align-items:baseline;gap:12px;margin-top:22px;flex-wrap:wrap`)}>
                        <span style={css(`font-family:'Instrument Serif',serif;font-size:48px;line-height:1`)}>
                          {vm.pay.leadPct}
                        </span>
                        <span style={css(`font-size:13px;color:var(--ink-2)`)}>
                          {vm.pay.leadText}
                        </span>
                      </div>
                      <div onMouseLeave={vm.payLeave} style={css(`display:flex;gap:3px;height:14px;margin-top:18px`)}>
                        {vm.pay.segs.map((s, i2) => (
                          <Fragment key={i2}>
                            <span onMouseEnter={s.enter} style={css(`flex:${s.grow} 1 0px;min-width:3px;border-radius:4px;background:${s.color};opacity:${s.op};transition:flex-grow 1s cubic-bezier(.22,1,.36,1),opacity .2s`)} />
                          </Fragment>
                        ))}
                      </div>
                      <div onMouseLeave={vm.payLeave} style={css(`margin-top:16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));column-gap:36px`)}>
                        {vm.pay.segs.map((s, i3) => (
                          <Fragment key={i3}>
                            <div onMouseEnter={s.enter} style={css(`display:grid;grid-template-columns:10px minmax(0,1fr) 50px auto;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--line);opacity:${s.op};transition:opacity .2s`)}>
                              <span style={css(`width:10px;height:10px;border-radius:3px;background:${s.color}`)} />
                              <span style={css(`min-width:0`)}>
                                <span style={css(`display:block;font-size:13.5px`)}>
                                  {s.name}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                  {s.count}
                                </span>
                              </span>
                              <span style={css(`text-align:right;font-size:13px;color:var(--ink-2);font-variant-numeric:tabular-nums`)}>
                                {s.pctStr}
                              </span>
                              <span style={css(`text-align:right;font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                                {s.amount}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                    </>
                  )}
                  {vm.pMsg.show && (
                    <>
                      <div style={css(`flex:1;padding:40px 0;text-align:center;font-size:13px;color:var(--ink-3)`)}>
                        {vm.pMsg.text}
                      </div>
                    </>
                  )}
                </section>
              </div>
            </>
          )}
        </section>
        <div style={css(`display:flex;flex-wrap:wrap;gap:20px;align-items:stretch`)}>
          <section style={css(`flex:2.1 1 560px;min-width:0;background:var(--surface);border-radius:24px;padding:${vm.ui.pp};display:flex;flex-direction:column`)}>
            <div style={css(`display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:flex-start`)}>
              <div>
                <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
                  {"Évolution des ventes"}
                </h2>
                <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:5px`)}>
                  {vm.chart.sub}
                </div>
              </div>
              <div style={css(`display:flex;align-items:center;gap:16px;flex-wrap:wrap`)}>
                <div style={css(`display:flex;padding:3px;border-radius:11px;background:var(--bg-2);gap:2px`)}>
                  {vm.metrics.map((m, i4) => (
                    <Fragment key={i4}>
                      <button onClick={m.pick} style={css(`height:28px;padding:0 12px;border-radius:8px;font-size:12.5px;font-weight:${m.fw};background:${m.bg};color:${m.color};box-shadow:${m.shadow};white-space:nowrap;transition:background .2s,color .2s`)}>
                        {m.label}
                      </button>
                    </Fragment>
                  ))}
                </div>
                <button onClick={vm.togglePrev} style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink-2);white-space:nowrap`)}>
                  <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${vm.prevSw.track};transition:background .25s`)}>
                    <span style={css(`position:absolute;top:2px;left:${vm.prevSw.x}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                  </span>
                  {" Comparer "}
                </button>
              </div>
            </div>
            {vm.chartOk && (
              <>
                <div style={css(`position:relative;height:${vm.ui.chartH}px;margin-top:30px`)}>
                  <div style={css(`position:absolute;left:0;right:0;top:0;bottom:30px`)}>
                    {vm.chart.ticks.map((t, i5) => (
                      <Fragment key={i5}>
                        <div style={css(`position:absolute;left:0;right:0;bottom:${t.b}%;display:flex;align-items:center;gap:10px;transform:translateY(50%);transition:bottom .6s`)}>
                          <span style={css(`width:42px;flex:none;font-size:11px;color:var(--ink-3);text-align:right;font-variant-numeric:tabular-nums`)}>
                            {t.label}
                          </span>
                          <span style={css(`flex:1;height:1px;background:var(--line)`)} />
                        </div>
                      </Fragment>
                    ))}
                    <div onMouseLeave={vm.chartLeave} style={css(`position:absolute;left:54px;right:0;top:0;bottom:0;display:flex;gap:${vm.chart.gap}px`)}>
                      {vm.chart.bars.map((b, i6) => (
                        <Fragment key={i6}>
                          <div onMouseEnter={b.enter} style={css(`position:relative;flex:1;min-width:0;height:100%`)}>
                            <div style={css(`position:absolute;top:-8px;bottom:-30px;left:-2px;right:-2px;border-radius:10px;background:var(--hover);opacity:${b.hl};transition:opacity .2s`)} />
                            <div style={css(`position:absolute;left:${vm.chart.inset}%;right:${vm.chart.inset}%;bottom:0;top:0`)}>
                              <div style={css(`position:absolute;left:0;right:0;bottom:0;height:${b.ph}%;border:1.5px solid var(--ghost);border-bottom:0;border-radius:7px 7px 0 0;opacity:${vm.chart.prevOp};transition:height .85s cubic-bezier(.22,1,.36,1) ${b.delay}ms,opacity .35s`)} />
                              <div style={css(`position:absolute;left:0;right:0;bottom:0;height:${b.h}%;min-height:2px;background:${b.fill};opacity:${b.op};border-radius:7px 7px 2px 2px;transition:height .85s cubic-bezier(.22,1,.36,1) ${b.delay}ms,opacity .25s`)} />
                            </div>
                            <div style={css(`position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:10px;font-size:11px;color:${b.lc};font-weight:${b.lw};white-space:nowrap;font-variant-numeric:tabular-nums`)}>
                              {b.label}
                            </div>
                            {b.hover && (
                              <>
                                <div style={css(`position:absolute;bottom:calc(${b.tipB}% + 14px);left:50%;transform:translateX(${b.tipX});z-index:5;background:var(--solid);color:var(--solid-ink);border-radius:12px;padding:10px 13px;min-width:168px;pointer-events:none;box-shadow:var(--shadow-pop);white-space:nowrap;animation:tipIn .18s ease-out both`)}>
                                  <div style={css(`font-size:11.5px;opacity:.72`)}>
                                    {b.tTitle}
                                  </div>
                                  <div style={css(`font-family:'Instrument Serif',serif;font-size:23px;line-height:1.1;margin-top:2px`)}>
                                    {b.tVal}
                                  </div>
                                  <div style={css(`display:flex;justify-content:space-between;gap:16px;font-size:11.5px;margin-top:6px;opacity:.8`)}>
                                    <span>
                                      {b.tPrev}
                                    </span>
                                    <span style={css(`font-weight:600`)}>
                                      {b.tDelta}
                                    </span>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        </Fragment>
                      ))}
                    </div>
                  </div>
                </div>
                <div style={css(`display:flex;gap:10px 22px;flex-wrap:wrap;margin-top:18px;padding-top:16px;border-top:1px solid var(--line);font-size:12.5px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                  <span style={css(`display:flex;align-items:center;gap:7px`)}>
                    <span style={css(`width:10px;height:10px;border-radius:3px;background:var(--accent)`)} />
                    {vm.chart.curLabel}
                    <span style={css(`color:var(--ink);font-weight:600`)}>
                      {vm.chart.curTotal}
                    </span>
                  </span>
                  <span style={css(`display:flex;align-items:center;gap:7px;opacity:${vm.chart.prevOp};transition:opacity .3s`)}>
                    <span style={css(`width:10px;height:10px;border-radius:3px;border:1.5px solid var(--ghost)`)} />
                    {vm.chart.prevLabel}
                    <span style={css(`color:var(--ink);font-weight:600`)}>
                      {vm.chart.prevTotal}
                    </span>
                  </span>
                  <span style={css(`margin-left:auto`)}>
                    {vm.chart.peak}
                  </span>
                </div>
              </>
            )}
            {vm.chartState.show && (
              <>
                <div style={css(`flex:1;min-height:${vm.ui.chartH}px;margin-top:30px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                    {vm.chartState.icon}
                  </span>
                  <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                    {vm.chartState.title}
                  </div>
                  <p style={css(`margin:0;max-width:400px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                    {vm.chartState.body}
                  </p>
                  <button onClick={vm.chartState.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                    {vm.chartState.cta}
                  </button>
                </div>
              </>
            )}
          </section>
          <section style={css(`flex:1 1 320px;min-width:0;background:var(--surface);border-radius:24px;padding:${vm.ui.pp};display:flex;flex-direction:column;order:${vm.ui.alertOrder}`)}>
            <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
              {"À surveiller"}
            </h2>
            <div style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink-3);margin-top:5px`)}>
              <span style={css(`position:relative;width:7px;height:7px;flex:none`)}>
                <span style={css(`position:absolute;inset:0;border-radius:50%;background:var(--pos)`)} />
                <span style={css(`position:absolute;inset:-4px;border-radius:50%;border:1.5px solid var(--pos);animation:pulse 2.4s ease-out infinite`)} />
              </span>
              {" En temps réel · "}
              {vm.alertsSub}
              {" "}
            </div>
            <div style={css(`display:flex;gap:6px;margin-top:18px;flex-wrap:wrap`)}>
              {vm.alertFilters.map((f, i7) => (
                <Fragment key={i7}>
                  <button onClick={f.pick} style={css(`height:30px;padding:0 12px;border-radius:999px;font-size:12.5px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};display:flex;gap:6px;align-items:center;transition:background .2s,color .2s`)}>
                    {f.label}
                    <span style={css(`opacity:.6;font-variant-numeric:tabular-nums`)}>
                      {f.n}
                    </span>
                  </button>
                </Fragment>
              ))}
            </div>
            <div style={css(`position:relative;flex:1;min-height:${vm.ui.alertMin}px;margin-top:12px`)}>
              <div style={css(`position:absolute;inset:0;overflow-y:auto;margin:0 -10px;padding:0 10px`)}>
                {vm.alerts.map((a, i8) => (
                  <Fragment key={i8}>
                    <button data-testid="alert-row" onClick={a.open} style={css(`width:100%;display:flex;gap:14px;align-items:flex-start;padding:12px;margin-bottom:2px;border-radius:14px;text-align:left;transition:background .2s;animation:rise .45s cubic-bezier(.22,1,.36,1) both`)} className="dov-h0">
                      <span style={css(`width:36px;height:36px;border-radius:11px;flex:none;display:grid;place-items:center;background:${a.tint};color:${a.color}`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                          {a.icon}
                        </span>
                      </span>
                      <span style={css(`flex:1;min-width:0`)}>
                        <span style={css(`display:flex;justify-content:space-between;gap:8px`)}>
                          <span style={css(`font-size:13.5px;font-weight:600`)}>
                            {a.title}
                          </span>
                          <span style={css(`font-size:11.5px;color:var(--ink-3);font-variant-numeric:tabular-nums;flex:none`)}>
                            {a.time}
                          </span>
                        </span>
                        <span style={css(`display:block;font-size:12.5px;color:var(--ink-2);margin-top:3px`)}>
                          {a.meta}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px`)}>
                          {a.where}
                        </span>
                      </span>
                    </button>
                  </Fragment>
                ))}
                {vm.alertsEmpty && (
                  <>
                    <div style={css(`height:100%;min-height:200px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:8px;color:var(--ink-3)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--pos)`)}>
                        {"task_alt"}
                      </span>
                      <div style={css(`font-family:'Instrument Serif',serif;font-size:24px;color:var(--ink)`)}>
                        {"Tout est en ordre"}
                      </div>
                      <div style={css(`font-size:13px`)}>
                        {"Aucune alerte pour cette sélection."}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </section>
        </div>
        <div style={css(`display:flex;flex-wrap:wrap;gap:20px;align-items:stretch`)}>
          <section style={css(`flex:1.45 1 520px;min-width:0;background:var(--surface);border-radius:24px;padding:${vm.ui.pp}`)}>
            <div style={css(`display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap`)}>
              <div>
                <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
                  {vm.perf.title}
                </h2>
                <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:5px`)}>
                  {vm.perf.sub}
                </div>
              </div>
              <button onClick={vm.perf.action} style={css(`font-size:12.5px;font-weight:500;color:var(--accent);display:flex;align-items:center;gap:4px`)}>
                {vm.perf.actionLabel}
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                  {"arrow_forward"}
                </span>
              </button>
            </div>
            <div style={css(`display:grid;grid-template-columns:${vm.ui.perfCols};gap:18px;margin-top:22px;padding-bottom:10px;font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3)`)}>
              <span>
                {vm.perf.c1}
              </span>
              <span style={css(`display:${vm.ui.perfBarDisp}`)}>
                {"Part du total"}
              </span>
              <span style={css(`text-align:right`)}>
                {"Chiffre d’affaires"}
              </span>
              <span style={css(`text-align:right;display:${vm.ui.perfExtraDisp}`)}>
                {"Commandes"}
              </span>
            </div>
            {vm.loading && (
              <>
                {vm.skRows.map((sk, i9) => (
                  <Fragment key={i9}>
                    <div style={css(`height:58px;border-top:1px solid var(--line);display:flex;align-items:center`)}>
                      <div style={css(`width:${sk.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                    </div>
                  </Fragment>
                ))}
              </>
            )}
            {vm.pOk && (
              <>
                {vm.perf.rows.map((r, i10) => (
                  <Fragment key={i10}>
                    <button onClick={r.pick} style={css(`width:100%;display:grid;grid-template-columns:${vm.ui.perfCols};gap:18px;align-items:center;padding:15px 0;border-top:1px solid var(--line);text-align:left;cursor:${r.cursor}`)} className="dov-h1">
                      <span style={css(`min-width:0`)}>
                        <span style={css(`display:block;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`)}>
                          {r.name}
                        </span>
                        <span style={css(`display:flex;align-items:center;gap:6px;font-size:12px;color:${r.stColor};margin-top:4px;white-space:nowrap;overflow:hidden`)}>
                          <span style={css(`width:6px;height:6px;border-radius:50%;flex:none;background:${r.stColor}`)} />
                          {r.status}
                        </span>
                      </span>
                      <span style={css(`display:${vm.ui.perfBarFlex};align-items:center;gap:10px`)}>
                        <span style={css(`position:relative;flex:1;height:8px;border-radius:4px;background:var(--track);overflow:hidden`)}>
                          <span style={css(`position:absolute;left:0;top:0;bottom:0;width:${r.w}%;border-radius:4px;background:${r.fill};transition:width 1s cubic-bezier(.22,1,.36,1) ${r.delay}ms`)} />
                        </span>
                        <span style={css(`width:44px;text-align:right;font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                          {r.share}
                        </span>
                      </span>
                      <span style={css(`text-align:right`)}>
                        <span style={css(`display:block;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                          {r.net}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:${r.dColor};margin-top:3px;font-variant-numeric:tabular-nums`)}>
                          {r.delta}
                        </span>
                      </span>
                      <span style={css(`text-align:right;display:${vm.ui.perfExtraDisp}`)}>
                        <span style={css(`display:block;font-size:13.5px;font-variant-numeric:tabular-nums`)}>
                          {r.orders}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                          {r.aov}
                        </span>
                      </span>
                    </button>
                  </Fragment>
                ))}
              </>
            )}
            {vm.pMsg.show && (
              <>
                <div style={css(`padding:40px 0;border-top:1px solid var(--line);text-align:center;font-size:13px;color:var(--ink-3)`)}>
                  {vm.pMsg.text}
                </div>
              </>
            )}
          </section>
          <section style={css(`flex:1 1 340px;min-width:0;background:var(--surface);border-radius:24px;padding:${vm.ui.pp}`)}>
            <div style={css(`display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap`)}>
              <div>
                <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
                  {"Meilleures ventes"}
                </h2>
                <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:5px`)}>
                  {vm.prod.sub}
                </div>
              </div>
              <div style={css(`display:flex;padding:3px;border-radius:11px;background:var(--bg-2);gap:2px`)}>
                {vm.prodSorts.map((m, i11) => (
                  <Fragment key={i11}>
                    <button onClick={m.pick} style={css(`height:28px;padding:0 12px;border-radius:8px;font-size:12.5px;font-weight:${m.fw};background:${m.bg};color:${m.color};box-shadow:${m.shadow};white-space:nowrap;transition:background .2s,color .2s`)}>
                      {m.label}
                    </button>
                  </Fragment>
                ))}
              </div>
            </div>
            <div style={css(`margin-top:18px`)}>
              {vm.loading && (
                <>
                  {vm.skRows.map((sk, i12) => (
                    <Fragment key={i12}>
                      <div style={css(`height:56px;border-top:1px solid var(--line);display:flex;align-items:center`)}>
                        <div style={css(`width:${sk.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                      </div>
                    </Fragment>
                  ))}
                </>
              )}
              {vm.pOk && (
                <>
                  {vm.prod.rows.map((r, i13) => (
                    <Fragment key={i13}>
                      <div style={css(`display:grid;grid-template-columns:30px minmax(0,1fr) auto;gap:14px;align-items:center;padding:12px 0;border-top:1px solid var(--line)`)}>
                        <span style={css(`font-family:'Instrument Serif',serif;font-size:22px;line-height:1;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                          {r.rank}
                        </span>
                        <span style={css(`min-width:0`)}>
                          <span style={css(`display:flex;align-items:baseline;gap:8px;min-width:0`)}>
                            <span style={css(`font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.name}
                            </span>
                            <span style={css(`font-size:12px;color:var(--ink-3);white-space:nowrap`)}>
                              {r.cat}
                            </span>
                          </span>
                          <span style={css(`display:block;position:relative;height:3px;border-radius:2px;background:var(--track);margin-top:8px;overflow:hidden`)}>
                            <span style={css(`position:absolute;left:0;top:0;bottom:0;width:${r.w}%;background:var(--accent);border-radius:2px;transition:width 1s cubic-bezier(.22,1,.36,1) ${r.delay}ms`)} />
                          </span>
                        </span>
                        <span style={css(`text-align:right`)}>
                          <span style={css(`display:block;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                            {r.primary}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                            {r.secondary}
                          </span>
                        </span>
                      </div>
                    </Fragment>
                  ))}
                </>
              )}
              {vm.pMsg.show && (
                <>
                  <div style={css(`padding:40px 0;border-top:1px solid var(--line);text-align:center;font-size:13px;color:var(--ink-3)`)}>
                    {vm.pMsg.text}
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
        <div style={css(`display:flex;flex-wrap:wrap;gap:20px;align-items:stretch`)}>
          <section style={css(`flex:1.6 1 560px;min-width:0;background:var(--surface);border-radius:24px;padding:${vm.ui.pp}`)}>
            <div style={css(`display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap`)}>
              <div>
                <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
                  {"Dernières ventes"}
                </h2>
                <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:5px`)}>
                  {vm.tx.sub}
                </div>
              </div>
              <button onClick={vm.goSales} style={css(`font-size:12.5px;font-weight:500;color:var(--accent);display:flex;align-items:center;gap:4px`)}>
                {"Voir toutes les ventes"}
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                  {"arrow_forward"}
                </span>
              </button>
            </div>
            <div style={css(`display:grid;grid-template-columns:${vm.ui.txCols};gap:14px;margin-top:22px;padding-bottom:10px;font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3)`)}>
              <span>
                {"Ticket"}
              </span>
              <span>
                {vm.tx.col2}
              </span>
              <span style={css(`display:${vm.ui.txCell}`)}>
                {"Heure"}
              </span>
              <span style={css(`display:${vm.ui.txCell}`)}>
                {"Paiement"}
              </span>
              <span style={css(`display:${vm.ui.txCell}`)}>
                {"Statut"}
              </span>
              <span style={css(`text-align:right`)}>
                {"Montant"}
              </span>
            </div>
            {vm.loading && (
              <>
                {vm.skRows.map((sk, i14) => (
                  <Fragment key={i14}>
                    <div style={css(`height:56px;border-top:1px solid var(--line);display:flex;align-items:center`)}>
                      <div style={css(`width:${sk.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                    </div>
                  </Fragment>
                ))}
              </>
            )}
            {vm.pOk && (
              <>
                <div style={css(`border-top:1px solid var(--line);padding-top:4px`)}>
                  {vm.tx.rows.map((t, i15) => (
                    <Fragment key={i15}>
                      <button data-testid="tx-row" onClick={t.open} style={css(`width:calc(100% + 20px);display:grid;grid-template-columns:${vm.ui.txCols};gap:14px;align-items:center;padding:11px 10px;margin:0 -10px;border-radius:12px;text-align:left;transition:background .2s`)} className="dov-h0">
                        <span style={css(`min-width:0`)}>
                          <span style={css(`display:block;font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums`)}>
                            {"N° "}
                            {t.no}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                            {t.caisse}
                          </span>
                        </span>
                        <span style={css(`min-width:0`)}>
                          <span style={css(`display:block;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`)}>
                            {t.c2}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`)}>
                            {t.c2sub}
                          </span>
                        </span>
                        <span style={css(`display:${vm.ui.txCell};font-size:13px;color:var(--ink-2);font-variant-numeric:tabular-nums`)}>
                          {t.time}
                        </span>
                        <span style={css(`display:${vm.ui.txCellFlex};align-items:center;gap:6px;font-size:13px;color:var(--ink-2);white-space:nowrap`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                            {t.payIcon}
                          </span>
                          {t.pay}
                        </span>
                        <span style={css(`display:${vm.ui.txCell}`)}>
                          <span style={css(`display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;font-size:11.5px;font-weight:600;background:${t.stBg};color:${t.stC};white-space:nowrap`)}>
                            {t.status}
                          </span>
                        </span>
                        <span style={css(`text-align:right;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;color:${t.amtC}`)}>
                          {t.amount}
                        </span>
                      </button>
                    </Fragment>
                  ))}
                </div>
                {vm.tx.pending.show && (
                  <>
                    <div style={css(`display:flex;align-items:center;gap:14px;padding:13px 16px;margin-top:10px;border-radius:14px;border:1px dashed var(--line-2);background:repeating-linear-gradient(135deg,transparent 0 7px,var(--hover) 7px 14px)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--warn)`)}>
                        {"cloud_off"}
                      </span>
                      <span style={css(`flex:1;min-width:0;font-size:13px`)}>
                        <span style={css(`display:block;font-weight:600`)}>
                          {vm.tx.pending.title}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                          {vm.tx.pending.sub}
                        </span>
                      </span>
                      <span style={css(`font-size:11.5px;font-weight:600;color:var(--warn);white-space:nowrap`)}>
                        {"Pas encore comptées"}
                      </span>
                    </div>
                  </>
                )}
              </>
            )}
            {vm.pMsg.show && (
              <>
                <div style={css(`padding:40px 0;border-top:1px solid var(--line);text-align:center;font-size:13px;color:var(--ink-3)`)}>
                  {vm.pMsg.text}
                </div>
              </>
            )}
          </section>
        </div>
        <div style={css(`display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 2px 8px;font-size:12px;color:var(--ink-3)`)}>
          <span>
            {"Montants en dinars (DT), TVA incluse. Chiffre d’affaires = ventes après remises et remboursements."}
          </span>
          <span>
            {vm.footNote}
          </span>
        </div>
      </div>
      <div onClick={vm.closeDrawer} style={css(`position:fixed;inset:0;z-index:80;background:rgba(20,16,12,.34);opacity:${vm.dr.op};pointer-events:${vm.dr.pe};transition:opacity .4s`)} />
      <aside data-testid="overview-drawer" data-open={vm.dr.op} style={css(`position:fixed;top:0;right:0;bottom:0;z-index:90;width:min(460px,100vw);background:var(--surface-2);box-shadow:var(--shadow-pop);transform:${vm.dr.tf};transition:transform .55s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column`)}>
        <div style={css(`display:flex;align-items:center;justify-content:space-between;padding:20px 28px;border-bottom:1px solid var(--line)`)}>
          <span style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
            {vm.dr.kicker}
          </span>
          <button onClick={vm.closeDrawer} aria-label="Fermer" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center`)} className="dov-h0">
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
              {"close"}
            </span>
          </button>
        </div>
        <div style={css(`flex:1;overflow-y:auto;padding:28px`)}>
          {vm.dr.isTx && (
            <>
              <div style={css(`display:flex;align-items:center;gap:10px`)}>
                <span style={css(`display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:600;background:${vm.dr.tx.stBg};color:${vm.dr.tx.stC}`)}>
                  {vm.dr.tx.status}
                </span>
                <span style={css(`font-size:12.5px;color:var(--ink-3)`)}>
                  {vm.dr.tx.when}
                </span>
              </div>
              <h3 style={css(`margin:14px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:42px;line-height:1`)}>
                {"Ticket N° "}
                {vm.dr.tx.no}
              </h3>
              <div style={css(`display:grid;grid-template-columns:1fr 1fr;gap:16px 20px;margin-top:24px;padding:18px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)`)}>
                {vm.dr.tx.meta.map((m, i16) => (
                  <Fragment key={i16}>
                    <div>
                      <div style={css(`font-size:11.5px;color:var(--ink-3)`)}>
                        {m.k}
                      </div>
                      <div style={css(`font-size:13.5px;font-weight:500;margin-top:3px`)}>
                        {m.v}
                      </div>
                    </div>
                  </Fragment>
                ))}
              </div>
              <div style={css(`font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);margin-top:24px`)}>
                {"Articles"}
              </div>
              <div style={css(`margin-top:8px`)}>
                {vm.dr.tx.items.map((i, i17) => (
                  <Fragment key={i17}>
                    <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)`)}>
                      <span style={css(`width:30px;height:30px;border-radius:9px;flex:none;background:var(--hover);display:grid;place-items:center;font-size:13px;font-weight:600`)}>
                        {i.q}
                      </span>
                      <span style={css(`flex:1;min-width:0`)}>
                        <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                          {i.n}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                          {i.sub}
                        </span>
                      </span>
                      <span style={css(`font-size:14px;font-weight:600;font-variant-numeric:tabular-nums`)}>
                        {i.t}
                      </span>
                    </div>
                  </Fragment>
                ))}
              </div>
              <div style={css(`display:flex;justify-content:space-between;align-items:baseline;margin-top:10px`)}>
                <span style={css(`font-size:14px;font-weight:600`)}>
                  {"Total"}
                </span>
                <span style={css(`font-family:'Instrument Serif',serif;font-size:38px;line-height:1;font-variant-numeric:tabular-nums`)}>
                  {vm.dr.tx.total}
                  {" "}
                  <span style={css(`font-family:'Geist',sans-serif;font-size:13px;font-weight:600;color:var(--ink-2)`)}>
                    {"DT"}
                  </span>
                </span>
              </div>
              <div style={css(`display:flex;gap:12px;align-items:flex-start;margin-top:24px;padding:14px 16px;border-radius:14px;background:var(--hover);font-size:12.5px;line-height:1.5;color:var(--ink-2)`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:${vm.dr.tx.syncC}`)}>
                  {vm.dr.tx.syncIcon}
                </span>
                <span>
                  {vm.dr.tx.syncText}
                </span>
              </div>
            </>
          )}
          {vm.dr.isAlert && (
            <>
              <span style={css(`width:52px;height:52px;border-radius:16px;display:grid;place-items:center;background:${vm.dr.al.tint};color:${vm.dr.al.color}`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:26px;line-height:1`)}>
                  {vm.dr.al.icon}
                </span>
              </span>
              <h3 style={css(`margin:18px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:36px;line-height:1.05;text-wrap:pretty`)}>
                {vm.dr.al.title}
              </h3>
              <div style={css(`font-size:13px;color:var(--ink-3);margin-top:8px`)}>
                {vm.dr.al.where}
                {" · "}
                {vm.dr.al.time}
              </div>
              <p style={css(`margin:18px 0 0;font-size:14px;line-height:1.6;color:var(--ink-2);text-wrap:pretty`)}>
                {vm.dr.al.desc}
              </p>
              <div style={css(`margin-top:22px;border-top:1px solid var(--line)`)}>
                {vm.dr.al.rows.map((m, i18) => (
                  <Fragment key={i18}>
                    <div style={css(`display:flex;justify-content:space-between;gap:16px;padding:13px 0;border-bottom:1px solid var(--line);font-size:13.5px`)}>
                      <span style={css(`color:var(--ink-3)`)}>
                        {m.k}
                      </span>
                      <span style={css(`font-weight:500;text-align:right;font-variant-numeric:tabular-nums`)}>
                        {m.v}
                      </span>
                    </div>
                  </Fragment>
                ))}
              </div>
            </>
          )}
        </div>
        <div style={css(`padding:18px 28px 22px;border-top:1px solid var(--line);display:flex;gap:10px`)}>
          {vm.dr.actions.map((ac, i19) => (
            <Fragment key={i19}>
              <button onClick={ac.run} style={css(`flex:1;height:46px;border-radius:14px;background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};font-size:13.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;animation:${ac.spin}`)}>
                  {ac.icon}
                </span>
                {ac.label}
                {" "}
              </button>
            </Fragment>
          ))}
        </div>
      </aside>
    </div>
  );
}
