// Phase 2.4G: source = the approved Owner Dashboard design ("Vos stocks" section and the stock drawer), extracted to stock.design.html (one display:contents root added).
// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { StockVM } from './stockVm';

export const StockViewCss = `.skx-h0:hover { background:var(--hover) !important; }
.skx-h1:hover { background:var(--accent-soft) !important; }
.skx-f2:focus { border-color:var(--accent) !important; box-shadow:0 0 0 3px var(--accent-soft) !important; }
.skx-h3:hover { color:var(--ink) !important; }`;

export function StockView({ vm }: { vm: StockVM }) {
  return (
    <div style={css(`display:contents`)}>
      <div style={css(`display:flex;flex-direction:column;gap:${vm.ui.gap}px;animation:rise .5s cubic-bezier(.22,1,.36,1) both`)}>
        <section style={css(`display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:20px`)}>
          <div style={css(`min-width:0;flex:1 1 420px`)}>
            <div style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
              {vm.sk.eyebrow}
            </div>
            <h1 style={css(`margin:12px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:${vm.ui.h1}px;line-height:1;letter-spacing:-.015em`)}>
              {"Vos "}
              <em style={css(`font-style:italic`)}>
                {"stocks"}
              </em>
            </h1>
            <p style={css(`margin:14px 0 0;max-width:640px;font-size:15px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
              {vm.sk.sub}
            </p>
          </div>
          <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px`)}>
            {vm.sk.tabs.map((tb, i0) => (
              <Fragment key={i0}>
                <button onClick={tb.pick} style={css(`height:36px;padding:0 16px;border-radius:10px;font-size:13px;white-space:nowrap;background:${tb.bg};color:${tb.color};box-shadow:${tb.shadow};font-weight:${tb.fw};transition:background .25s,color .25s,box-shadow .25s`)}>
                  {tb.label}
                </button>
              </Fragment>
            ))}
          </div>
        </section>
        {vm.sk.stale.show && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;border:1px dashed var(--line-2);font-size:13px;color:var(--ink-2);flex-wrap:wrap;animation:rise .5s ease both`)}>
              <span style={css(`width:30px;height:16px;border-radius:4px;flex:none;background:repeating-linear-gradient(135deg,var(--warn) 0 2px,transparent 2px 5px)`)} />
              <span style={css(`flex:1;min-width:220px;line-height:1.5`)}>
                <span style={css(`font-weight:600;color:var(--ink)`)}>
                  {vm.sk.stale.title}
                </span>
                {" "}
                {vm.sk.stale.body}
              </span>
              <button onClick={vm.sk.stale.open} style={css(`white-space:nowrap;height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="skx-h0">
                {"Voir le détail"}
              </button>
            </div>
          </>
        )}
        {vm.sk.tStock && (
          <>
            <section style={css(`display:grid;grid-template-columns:repeat(3,minmax(0,1fr))`)}>
              {vm.sk.kpis.map((k, i1) => (
                <Fragment key={i1}>
                  <button onClick={k.pick} style={css(`text-align:left;min-width:0;padding:${k.pad};border-left:${k.bl};display:flex;flex-direction:column`)}>
                    <span style={css(`display:flex;align-items:center;gap:8px;font-size:13px;color:var(--ink-2);font-weight:500;white-space:nowrap`)}>
                      <span style={css(`width:7px;height:7px;border-radius:50%;flex:none;background:${k.c}`)} />
                      {k.label}
                    </span>
                    {vm.loading && (
                      <>
                        <span style={css(`display:block;margin-top:14px;width:50%;height:${vm.ui.kpiN}px;border-radius:12px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                      </>
                    )}
                    {vm.ready && (
                      <>
                        <span style={css(`display:block;margin-top:10px;font-family:'Instrument Serif',serif;font-size:${vm.ui.kpiN}px;line-height:1;letter-spacing:-.015em;font-variant-numeric:tabular-nums;color:${k.nc};animation:rise .5s cubic-bezier(.22,1,.36,1) both`)}>
                          {k.n}
                        </span>
                      </>
                    )}
                    <span style={css(`display:block;margin-top:10px;font-size:12.5px;color:var(--ink-3);min-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%`)}>
                      {k.sub}
                    </span>
                    <span style={css(`display:block;margin-top:12px;height:2px;border-radius:1px;width:${k.w}%;background:var(--accent);transition:width .45s cubic-bezier(.22,1,.36,1)`)} />
                  </button>
                </Fragment>
              ))}
            </section>
            <section style={css(`display:flex;flex-direction:column;gap:12px`)}>
              <div style={css(`display:flex;flex-wrap:wrap;gap:10px;align-items:center`)}>
                <label style={css(`display:flex;align-items:center;flex:${vm.ui.prSearchFlex};height:42px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2)`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:var(--ink-3);margin-left:13px`)}>
                    {"search"}
                  </span>
                  <input value={vm.sk.q} onChange={vm.sk.setQ} placeholder="Rechercher un produit" aria-label="Rechercher un produit" style={css(`flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;padding:0 10px;font-size:13.5px`)} />
                  {vm.sk.qOn && (
                    <>
                      <button onClick={vm.sk.clearQ} aria-label="Effacer" style={css(`width:30px;height:30px;margin-right:6px;border-radius:50%;display:grid;place-items:center;color:var(--ink-2)`)} className="skx-h0">
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                          {"close"}
                        </span>
                      </button>
                    </>
                  )}
                </label>
                <div data-pop="sk-cat" style={css(`position:relative`)}>
                  <button onClick={vm.sk.toggleCat} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:${vm.sk.catBtn.bg};border:1px solid ${vm.sk.catBtn.bd};font-size:13px;white-space:nowrap;transition:background .2s`)}>
                    <span style={css(`color:var(--ink-3)`)}>
                      {"Catégorie"}
                    </span>
                    <span style={css(`font-weight:600`)}>
                      {vm.sk.catBtn.label}
                    </span>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;color:var(--ink-3)`)}>
                      {"expand_more"}
                    </span>
                  </button>
                  <div style={css(`position:absolute;top:calc(100% + 8px);left:0;width:240px;z-index:25;max-height:320px;overflow-y:auto;background:var(--pop);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-pop);padding:6px;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1);opacity:${vm.sk.catPop.op};transform:${vm.sk.catPop.tf};pointer-events:${vm.sk.catPop.pe};transform-origin:top left`)}>
                    {vm.sk.catOpts.map((co, i2) => (
                      <Fragment key={i2}>
                        <button onClick={co.pick} style={css(`width:100%;height:40px;display:flex;align-items:center;gap:10px;padding:0 12px;border-radius:10px;text-align:left;font-size:13.5px;background:${co.bg}`)} className="skx-h0">
                          <span style={css(`flex:1`)}>
                            {co.name}
                          </span>
                          <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                            {co.n}
                          </span>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;color:var(--accent);opacity:${co.check}`)}>
                            {"check"}
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </div>
                <div style={css(`flex:1`)} />
                <span style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink-3);white-space:nowrap`)}>
                  <span style={css(`width:7px;height:7px;border-radius:50%;background:${vm.sk.syncC}`)} />
                  {vm.sk.sync}
                </span>
              </div>
              <div style={css(`display:flex;flex-wrap:${vm.ui.prChipWrap};gap:6px;overflow-x:${vm.ui.prChipOx};margin:0 -2px;padding:2px`)}>
                {vm.sk.chips.map((f, i3) => (
                  <Fragment key={i3}>
                    <button onClick={f.pick} style={css(`flex:none;height:32px;padding:0 13px;border-radius:999px;font-size:12.5px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};display:flex;gap:6px;align-items:center;white-space:nowrap;transition:background .2s,color .2s,border-color .2s`)}>
                      {f.label}
                      <span style={css(`opacity:.6;font-variant-numeric:tabular-nums`)}>
                        {f.n}
                      </span>
                    </button>
                  </Fragment>
                ))}
              </div>
            </section>
            <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0`)}>
              {vm.loading && (
                <>
                  {vm.sales.skel.map((sk2, i4) => (
                    <Fragment key={i4}>
                      <div style={css(`height:64px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:14px`)}>
                        <div style={css(`width:44px;height:44px;border-radius:12px;flex:none;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                        <div style={css(`width:${sk2.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                      </div>
                    </Fragment>
                  ))}
                </>
              )}
              {vm.sk.showList && (
                <>
                  <div style={css(`opacity:${vm.sales.tb.op};transform:translateY(${vm.sales.tb.y}px);transition:${vm.sales.tb.tr}`)}>
                    {vm.sk.rows.map((r, i5) => (
                      <Fragment key={i5}>
                        <button onClick={r.open} style={css(`width:calc(100% + 20px);display:grid;grid-template-columns:${vm.ui.skCols};gap:16px;align-items:center;padding:10px;margin:0 -10px;border-radius:12px;text-align:left;border-bottom:1px solid var(--line);transition:background .2s`)} className="skx-h0">
                          <span style={css(`width:${vm.ui.skTh}px;height:${vm.ui.skTh}px;border-radius:12px;background:${r.tint};color:${r.c};display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:21px;line-height:1`)}>
                            <span style={css(`padding-bottom:2px`)}>
                              {r.letter}
                            </span>
                          </span>
                          <span style={css(`min-width:0`)}>
                            <span style={css(`display:block;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${r.nc}`)}>
                              {r.name}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:${r.subC};margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.sub}
                            </span>
                          </span>
                          <span style={css(`text-align:right;min-width:0`)}>
                            <span style={css(`display:flex;align-items:baseline;justify-content:flex-end;gap:5px;white-space:nowrap`)}>
                              {r.stale && (
                                <>
                                  <span title={r.staleT} style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1;color:var(--warn);align-self:center`)}>
                                    {"history"}
                                  </span>
                                </>
                              )}
                              <span style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1;font-variant-numeric:tabular-nums;color:${r.qc};text-decoration:${r.qDeco};text-decoration-color:var(--warn);text-underline-offset:4px`)}>
                                {r.qty}
                              </span>
                              <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                                {r.unit}
                              </span>
                            </span>
                            <span style={css(`display:block;font-size:11.5px;color:${r.q2c};margin-top:4px;white-space:nowrap`)}>
                              {r.q2}
                            </span>
                          </span>
                          <span style={css(`display:${vm.ui.skPillD};justify-content:flex-start`)}>
                            <span style={css(`display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:600;background:${r.stBg};color:${r.c};white-space:nowrap`)}>
                              {r.st}
                            </span>
                          </span>
                          <span style={css(`display:${vm.ui.skPillD};justify-content:flex-end;color:var(--ink-3)`)}>
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                              {"chevron_right"}
                            </span>
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </>
              )}
              {vm.sk.state.show && (
                <>
                  <div style={css(`min-height:300px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px;animation:rise .45s ease both`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                      {vm.sk.state.icon}
                    </span>
                    <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                      {vm.sk.state.title}
                    </div>
                    <p style={css(`margin:0;max-width:420px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                      {vm.sk.state.body}
                    </p>
                    {vm.sk.state.hasCta && (
                      <>
                        <button onClick={vm.sk.state.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                          {vm.sk.state.cta}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </section>
          </>
        )}
        {vm.sk.tCount && (
          <>
            <section style={css(`display:flex;flex-wrap:wrap;gap:12px;align-items:center;animation:rise .4s cubic-bezier(.22,1,.36,1) both`)}>
              {vm.inv.multi && (
                <>
                  <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px;overflow-x:auto;max-width:100%`)}>
                    {vm.inv.brs.map((b, i6) => (
                      <Fragment key={i6}>
                        <button onClick={b.pick} style={css(`height:34px;padding:0 14px;border-radius:10px;font-size:13px;white-space:nowrap;display:flex;align-items:center;gap:6px;background:${b.bg};color:${b.color};box-shadow:${b.shadow};font-weight:${b.fw};transition:background .25s,color .25s,box-shadow .25s`)}>
                          {b.label}
                          {b.off && (
                            <>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:14px;line-height:1;color:var(--warn)`)}>
                                {"cloud_off"}
                              </span>
                            </>
                          )}
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </>
              )}
              <span style={css(`font-size:13px;color:var(--ink-2)`)}>
                {vm.inv.progress}
              </span>
              <div style={css(`flex:1`)} />
              {vm.inv.editing && (
                <>
                  <button onClick={vm.inv.fill} style={css(`height:36px;padding:0 12px;border-radius:999px;font-size:12.5px;font-weight:500;color:var(--accent);display:flex;align-items:center;gap:6px;white-space:nowrap`)} className="skx-h1">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                      {"done_all"}
                    </span>
                    {"Le reste est conforme"}
                  </button>
                </>
              )}
            </section>
            {vm.inv.offWarn && (
              <>
                <div style={css(`display:flex;gap:12px;align-items:flex-start;padding:13px 16px;border-radius:14px;background:var(--warn-soft);font-size:12.5px;line-height:1.5;color:var(--ink)`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--warn)`)}>
                    {"cloud_off"}
                  </span>
                  <span>
                    {vm.inv.offTxt}
                  </span>
                </div>
              </>
            )}
            {vm.inv.done.show && (
              <>
                <div style={css(`display:flex;gap:12px;align-items:center;padding:13px 16px;border-radius:14px;background:var(--pos-soft);font-size:13px;color:var(--ink);animation:rise .4s ease both`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:var(--pos)`)}>
                    {"task_alt"}
                  </span>
                  <span style={css(`flex:1`)}>
                    {vm.inv.done.text}
                  </span>
                </div>
              </>
            )}
            <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0`)}>
              {vm.inv.editing && (
                <>
                  {vm.inv.hasItems && (
                    <>
                      <div style={css(`display:grid;grid-template-columns:${vm.ui.invCols};gap:14px;padding-bottom:10px;border-bottom:1px solid var(--line);font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3)`)}>
                        <span>
                          {"Produit"}
                        </span>
                        <span style={css(`display:${vm.ui.invExpD};text-align:right`)}>
                          {"Attendu"}
                        </span>
                        <span style={css(`text-align:right`)}>
                          {"Compté"}
                        </span>
                        <span style={css(`text-align:right`)}>
                          {"Écart"}
                        </span>
                      </div>
                      {vm.inv.rows.map((r, i7) => (
                        <Fragment key={i7}>
                          <div style={css(`display:grid;grid-template-columns:${vm.ui.invCols};gap:14px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)`)}>
                            <span style={css(`min-width:0`)}>
                              <span style={css(`display:block;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                {r.name}
                              </span>
                              <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                {r.sub}
                              </span>
                            </span>
                            <span style={css(`display:${vm.ui.invExpD};text-align:right;font-size:14px;color:var(--ink-2);font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                              {r.exp}
                            </span>
                            <input value={r.val} onChange={r.set} inputMode="numeric" placeholder={r.ph} aria-label={r.aria} style={css(`width:100%;height:42px;border-radius:12px;border:1px solid ${r.bd};background:${r.bg};padding:0 12px;font-size:15px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums;outline:0;transition:border-color .2s,box-shadow .2s,background .2s`)} className="skx-f2" />
                            <span style={css(`text-align:right;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:${r.dc};white-space:nowrap`)}>
                              {r.diff}
                            </span>
                          </div>
                        </Fragment>
                      ))}
                      <div style={css(`display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-top:18px`)}>
                        <span style={css(`font-size:12.5px;color:var(--ink-3);max-width:420px;line-height:1.5`)}>
                          {"Comptez ce qui est physiquement présent. Les produits laissés vides ne seront pas modifiés."}
                        </span>
                        <div style={css(`display:flex;gap:8px`)}>
                          {vm.inv.canReset && (
                            <>
                              <button onClick={vm.inv.reset} style={css(`height:46px;padding:0 16px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                                {"Effacer"}
                              </button>
                            </>
                          )}
                          <button onClick={vm.inv.toReview} style={css(`height:46px;padding:0 20px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px;white-space:nowrap;opacity:${vm.inv.revOp}`)}>
                            {"Vérifier les écarts"}
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                              {"arrow_forward"}
                            </span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                  {vm.inv.state.show && (
                    <>
                      <div style={css(`min-height:300px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px;animation:rise .45s ease both`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                          {vm.inv.state.icon}
                        </span>
                        <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                          {vm.inv.state.title}
                        </div>
                        <p style={css(`margin:0;max-width:420px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                          {vm.inv.state.body}
                        </p>
                        {vm.inv.state.hasCta && (
                          <>
                            <button onClick={vm.inv.state.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                              {vm.inv.state.cta}
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
              {vm.inv.review && (
                <>
                  <div style={css(`animation:rise .45s cubic-bezier(.22,1,.36,1) both`)}>
                    <div style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
                      {"Vérification · "}
                      {vm.inv.brName}
                    </div>
                    <div style={css(`margin-top:10px;font-family:'Instrument Serif',serif;font-size:40px;line-height:1.05`)}>
                      {vm.inv.title}
                    </div>
                    <p style={css(`margin:8px 0 0;font-size:13.5px;line-height:1.55;color:var(--ink-2);max-width:560px`)}>
                      {vm.inv.summary}
                    </p>
                    <div style={css(`margin-top:18px;border-top:1px solid var(--line)`)}>
                      {vm.inv.diffs.map((r, i8) => (
                        <Fragment key={i8}>
                          <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)`)}>
                            <span style={css(`flex:1;min-width:0`)}>
                              <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                                {r.name}
                              </span>
                              <span style={css(`display:block;font-size:12.5px;color:var(--ink-3);margin-top:3px;font-variant-numeric:tabular-nums`)}>
                                {r.line}
                              </span>
                            </span>
                            <span style={css(`display:inline-flex;align-items:center;height:26px;padding:0 11px;border-radius:999px;font-size:13px;font-weight:600;background:${r.bg};color:${r.c};font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                              {r.diff}
                            </span>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                    <div style={css(`display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:20px`)}>
                      <button onClick={vm.inv.back} style={css(`height:46px;padding:0 16px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                        {"Modifier le comptage"}
                      </button>
                      <button onClick={vm.inv.validate} style={css(`height:46px;padding:0 20px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px;white-space:nowrap`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                          {"check"}
                        </span>
                        {"Valider l’inventaire"}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          </>
        )}
        {vm.sk.tHist && (
          <>
            <section style={css(`display:flex;flex-direction:column;gap:12px;animation:rise .4s cubic-bezier(.22,1,.36,1) both`)}>
              <div style={css(`display:flex;flex-wrap:wrap;gap:10px;align-items:center`)}>
                <label style={css(`display:flex;align-items:center;flex:${vm.ui.prSearchFlex};height:42px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2)`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:var(--ink-3);margin-left:13px`)}>
                    {"search"}
                  </span>
                  <input value={vm.hi.q} onChange={vm.hi.setQ} placeholder="Rechercher un produit" aria-label="Rechercher un produit" style={css(`flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;padding:0 10px;font-size:13.5px`)} />
                  {vm.hi.qOn && (
                    <>
                      <button onClick={vm.hi.clearQ} aria-label="Effacer" style={css(`width:30px;height:30px;margin-right:6px;border-radius:50%;display:grid;place-items:center;color:var(--ink-2)`)} className="skx-h0">
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                          {"close"}
                        </span>
                      </button>
                    </>
                  )}
                </label>
                <button onClick={vm.hi.toggleF} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:${vm.hi.fBtn.bg};border:1px solid ${vm.hi.fBtn.bd};font-size:13px;font-weight:500;white-space:nowrap;transition:background .25s,border-color .25s`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                    {vm.hi.fBtn.ic}
                  </span>
                  {"Filtres"}
                  {vm.hi.fBtn.n && (
                    <>
                      <span style={css(`min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--accent);color:var(--accent-ink);font-size:11px;font-weight:600;display:grid;place-items:center`)}>
                        {vm.hi.fBtn.n}
                      </span>
                    </>
                  )}
                </button>
                <div style={css(`flex:1`)} />
                <span style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--ink-3);white-space:nowrap`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                    {"lock"}
                  </span>
                  {"Lecture seule"}
                </span>
              </div>
              {vm.hi.fOpen && (
                <>
                  <div style={css(`display:flex;flex-direction:column;gap:8px;animation:rise .35s cubic-bezier(.22,1,.36,1) both`)}>
                    <div style={css(`display:flex;flex-wrap:wrap;gap:6px;align-items:center`)}>
                      <span style={css(`font-size:12px;color:var(--ink-3);width:92px`)}>
                        {"Mouvement"}
                      </span>
                      {vm.hi.types.map((f, i9) => (
                        <Fragment key={i9}>
                          <button onClick={f.pick} style={css(`flex:none;height:32px;padding:0 13px;border-radius:999px;font-size:12.5px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};display:flex;gap:6px;align-items:center;white-space:nowrap;transition:background .2s,color .2s,border-color .2s`)}>
                            {f.label}
                            <span style={css(`opacity:.6;font-variant-numeric:tabular-nums`)}>
                              {f.n}
                            </span>
                          </button>
                        </Fragment>
                      ))}
                    </div>
                    {vm.hi.multi && (
                      <>
                        <div style={css(`display:flex;flex-wrap:wrap;gap:6px;align-items:center`)}>
                          <span style={css(`font-size:12px;color:var(--ink-3);width:92px`)}>
                            {"Établissement"}
                          </span>
                          {vm.hi.brs.map((f, i10) => (
                            <Fragment key={i10}>
                              <button onClick={f.pick} style={css(`flex:none;height:32px;padding:0 13px;border-radius:999px;font-size:12.5px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};display:flex;gap:6px;align-items:center;white-space:nowrap;transition:background .2s,color .2s,border-color .2s`)}>
                                {f.label}
                                <span style={css(`opacity:.6;font-variant-numeric:tabular-nums`)}>
                                  {f.n}
                                </span>
                              </button>
                            </Fragment>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
            </section>
            <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0`)}>
              {vm.hi.show && (
                <>
                  <div style={css(`opacity:${vm.sales.tb.op};transform:translateY(${vm.sales.tb.y}px);transition:${vm.sales.tb.tr}`)}>
                    {vm.hi.groups.map((g, i11) => (
                      <Fragment key={i11}>
                        <div style={css(`padding-bottom:6px`)}>
                          <div style={css(`display:flex;align-items:baseline;gap:10px;padding:14px 0 8px;border-bottom:1px solid var(--line)`)}>
                            <span style={css(`font-family:'Instrument Serif',serif;font-size:23px;line-height:1.1`)}>
                              {g.day}
                            </span>
                            <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                              {g.n}
                            </span>
                          </div>
                          {g.rows.map((r, i12) => (
                            <Fragment key={i12}>
                              <div style={css(`display:grid;grid-template-columns:${vm.ui.hCols};gap:14px;align-items:center;padding:11px 0;border-bottom:1px solid var(--line)`)}>
                                {vm.ui.notMobile && (
                                  <>
                                    <span style={css(`font-size:13px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                                      {r.time}
                                    </span>
                                  </>
                                )}
                                <span style={css(`min-width:0`)}>
                                  <span style={css(`display:block;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                    {r.name}
                                  </span>
                                  <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                    {r.sub}
                                  </span>
                                </span>
                                <span style={css(`display:${vm.ui.hReasonD};min-width:0`)}>
                                  <span style={css(`display:flex;align-items:center;gap:7px;font-size:13px;color:var(--ink-2)`)}>
                                    <span style={css(`width:6px;height:6px;border-radius:50%;flex:none;background:${r.tc}`)} />
                                    <span style={css(`white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                      {r.reason}
                                    </span>
                                  </span>
                                  {r.hasNote && (
                                    <>
                                      <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-style:italic`)}>
                                        {"« "}
                                        {r.note}
                                        {" »"}
                                      </span>
                                    </>
                                  )}
                                </span>
                                <span style={css(`display:${vm.ui.hByD};font-size:13px;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                  {r.by}
                                </span>
                                <span style={css(`text-align:right;white-space:nowrap`)}>
                                  <span style={css(`display:block;font-size:14.5px;font-weight:600;font-variant-numeric:tabular-nums;color:${r.dc}`)}>
                                    {r.d}
                                  </span>
                                  {r.pending && (
                                    <>
                                      <span style={css(`display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:600;color:var(--warn);margin-top:3px`)}>
                                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:13px;line-height:1`)}>
                                          {"cloud_off"}
                                        </span>
                                        {"En attente"}
                                      </span>
                                    </>
                                  )}
                                </span>
                              </div>
                            </Fragment>
                          ))}
                        </div>
                      </Fragment>
                    ))}
                    {vm.hi.more && (
                      <>
                        <div style={css(`display:flex;justify-content:center;padding-top:16px`)}>
                          <button onClick={vm.hi.loadMore} style={css(`height:36px;padding:0 16px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="skx-h0">
                            {vm.hi.moreLabel}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
              {vm.hi.state.show && (
                <>
                  <div style={css(`min-height:300px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px;animation:rise .45s ease both`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                      {vm.hi.state.icon}
                    </span>
                    <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                      {vm.hi.state.title}
                    </div>
                    <p style={css(`margin:0;max-width:420px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                      {vm.hi.state.body}
                    </p>
                    {vm.hi.state.hasCta && (
                      <>
                        <button onClick={vm.hi.state.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                          {vm.hi.state.cta}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </section>
          </>
        )}
        <div style={css(`display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 2px 8px;font-size:12px;color:var(--ink-3)`)}>
          <span>
            {"Les ventes encaissées sont déduites automatiquement du stock. Les mouvements enregistrés ne peuvent pas être modifiés."}
          </span>
          <span>
            {vm.sk.foot}
          </span>
        </div>
      </div>
      <div onClick={vm.closeStock} style={css(`position:fixed;inset:0;z-index:83;background:rgba(20,16,12,.34);opacity:${vm.sd.op};pointer-events:${vm.sd.pe};transition:opacity .4s`)} />
      <aside style={css(`position:fixed;top:0;right:0;bottom:0;z-index:93;width:${vm.ui.edW};background:var(--surface-2);box-shadow:var(--shadow-pop);transform:${vm.sd.tf};transition:transform .6s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column`)}>
        <div style={css(`display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px 14px 28px;border-bottom:1px solid var(--line)`)}>
          <span style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
            {vm.sd.kicker}
          </span>
          <button onClick={vm.closeStock} aria-label="Fermer" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center`)} className="skx-h0">
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
              {"close"}
            </span>
          </button>
        </div>
        <div style={css(`flex:1;overflow-y:auto`)}>
          {vm.sd.has && (
            <>
              <div style={css(`padding:${vm.ui.odPad};display:flex;flex-direction:column;gap:24px`)}>
                <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .06s both`)}>
                  <h3 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:38px;line-height:1.02;letter-spacing:-.01em`)}>
                    {vm.sd.name}
                  </h3>
                  <div style={css(`font-size:13px;color:var(--ink-3);margin-top:8px`)}>
                    {vm.sd.sub}
                  </div>
                </div>
                {vm.sd.untracked && (
                  <>
                    <div style={css(`border:1px dashed var(--line-2);border-radius:18px;padding:24px;display:flex;flex-direction:column;align-items:flex-start;gap:10px;animation:rise .5s cubic-bezier(.22,1,.36,1) .1s both`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:26px;line-height:1;color:var(--ink-3)`)}>
                        {"inventory_2"}
                      </span>
                      <div style={css(`font-family:'Instrument Serif',serif;font-size:26px;line-height:1.1`)}>
                        {"Stock non suivi"}
                      </div>
                      <p style={css(`margin:0;font-size:13.5px;line-height:1.55;color:var(--ink-2)`)}>
                        {"Pratique pour les produits préparés à la demande, comme les cafés. Activez le suivi pour les produits que vous achetez ou préparez à l’avance : vous serez prévenu quand il en reste peu."}
                      </p>
                      <button onClick={vm.sd.startTrack} style={css(`margin-top:6px;height:42px;padding:0 18px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                          {"add_chart"}
                        </span>
                        {"Suivre ce stock"}
                      </button>
                    </div>
                  </>
                )}
                {vm.sd.tracked && (
                  <>
                    {vm.sd.multi && (
                      <>
                        <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .1s both`)}>
                          <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                            <span>
                              {"Établissement"}
                            </span>
                            <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                              {"Touchez pour choisir"}
                            </span>
                          </div>
                          <div style={css(`display:flex;flex-direction:column;gap:6px`)}>
                            {vm.sd.brs.map((b, i13) => (
                              <Fragment key={i13}>
                                <button onClick={b.pick} style={css(`display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;border:1px solid ${b.bd};background:${b.bg};text-align:left;transition:border-color .2s,background .2s`)}>
                                  <span style={css(`width:16px;height:16px;border-radius:50%;flex:none;border:1.5px solid ${b.rb};display:grid;place-items:center;transition:border-color .2s`)}>
                                    <span style={css(`width:8px;height:8px;border-radius:50%;background:var(--accent);transform:scale(${b.dot});transition:transform .3s cubic-bezier(.3,1.5,.5,1)`)} />
                                  </span>
                                  <span style={css(`flex:1;min-width:0`)}>
                                    <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                                      {b.name}
                                    </span>
                                    <span style={css(`display:block;font-size:12px;color:${b.subC};margin-top:2px`)}>
                                      {b.sub}
                                    </span>
                                  </span>
                                  <span style={css(`font-family:'Instrument Serif',serif;font-size:22px;line-height:1;font-variant-numeric:tabular-nums;color:${b.c}`)}>
                                    {b.n}
                                  </span>
                                </button>
                              </Fragment>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                    <div style={css(`display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding:18px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);flex-wrap:wrap;animation:rise .5s cubic-bezier(.22,1,.36,1) .12s both`)}>
                      <div>
                        <div style={css(`font-size:12.5px;color:var(--ink-3)`)}>
                          {vm.sd.curLbl}
                        </div>
                        <div style={css(`display:flex;align-items:baseline;gap:8px;margin-top:6px`)}>
                          <span style={css(`font-family:'Instrument Serif',serif;font-size:56px;line-height:.95;font-variant-numeric:tabular-nums;color:${vm.sd.curC}`)}>
                            {vm.sd.cur}
                          </span>
                          <span style={css(`font-size:14px;color:var(--ink-2)`)}>
                            {vm.sd.unitL}
                          </span>
                        </div>
                      </div>
                      <div style={css(`display:flex;flex-direction:column;align-items:flex-end;gap:6px`)}>
                        <span style={css(`display:inline-flex;align-items:center;height:26px;padding:0 11px;border-radius:999px;font-size:12px;font-weight:600;background:${vm.sd.stBg};color:${vm.sd.curC}`)}>
                          {vm.sd.st}
                        </span>
                        <span style={css(`font-size:12px;color:${vm.sd.noteC};text-align:right`)}>
                          {vm.sd.curNote}
                        </span>
                      </div>
                    </div>
                    {vm.sd.hint.show && (
                      <>
                        <div style={css(`display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:13px 16px;border-radius:14px;background:${vm.sd.hint.bg};font-size:12.5px;line-height:1.5;color:var(--ink);margin-top:-8px;animation:rise .35s ease both`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:${vm.sd.hint.c}`)}>
                            {vm.sd.hint.icon}
                          </span>
                          <span style={css(`flex:1;min-width:180px`)}>
                            {vm.sd.hint.text}
                          </span>
                          <button onClick={vm.sd.hint.run} style={css(`height:32px;padding:0 14px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:12.5px;font-weight:600;white-space:nowrap`)}>
                            {vm.sd.hint.cta}
                          </button>
                        </div>
                      </>
                    )}
                    <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .16s both`)}>
                      <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px`)}>
                        {vm.sd.modes.map((m, i14) => (
                          <Fragment key={i14}>
                            <button onClick={m.pick} style={css(`flex:1;height:38px;border-radius:10px;font-size:13px;display:flex;align-items:center;justify-content:center;gap:6px;background:${m.bg};color:${m.color};box-shadow:${m.shadow};font-weight:${m.fw};transition:background .25s,color .25s,box-shadow .25s`)}>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                                {m.icon}
                              </span>
                              {m.label}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                    <div style={css(`display:grid;grid-template-columns:${vm.ui.edCols};gap:14px;animation:rise .5s cubic-bezier(.22,1,.36,1) .2s both`)}>
                      <div>
                        <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                          <span>
                            {vm.sd.qLbl}
                          </span>
                          <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                            {vm.sd.unitL}
                          </span>
                        </div>
                        <div style={css(`display:flex;align-items:center;height:52px;border-radius:14px;border:1px solid ${vm.sd.qBd};background:var(--surface);transition:border-color .2s`)}>
                          <button onClick={vm.sd.dec} aria-label="Moins" style={css(`width:48px;height:100%;display:grid;place-items:center;color:var(--ink-2)`)} className="skx-h3">
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
                              {"remove"}
                            </span>
                          </button>
                          <input value={vm.sd.qv} onChange={vm.sd.setQ} inputMode="numeric" placeholder="0" aria-label={vm.sd.qLbl} style={css(`flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;text-align:center;font-family:'Instrument Serif',serif;font-size:28px;font-variant-numeric:tabular-nums`)} />
                          <button onClick={vm.sd.inc} aria-label="Plus" style={css(`width:48px;height:100%;display:grid;place-items:center;color:var(--ink-2)`)} className="skx-h3">
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
                              {"add"}
                            </span>
                          </button>
                        </div>
                        {vm.sd.hasQErr && (
                          <>
                            <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                                {"error"}
                              </span>
                              {vm.sd.qErr}
                            </div>
                          </>
                        )}
                      </div>
                      <div style={css(`display:flex;flex-direction:column;justify-content:flex-end`)}>
                        <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                          <span>
                            {"Après validation"}
                          </span>
                        </div>
                        <div style={css(`height:52px;display:flex;align-items:center;gap:10px;padding:0 4px;font-variant-numeric:tabular-nums`)}>
                          <span style={css(`font-family:'Instrument Serif',serif;font-size:26px;color:var(--ink-3)`)}>
                            {vm.sd.cur}
                          </span>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--ink-3)`)}>
                            {"arrow_forward"}
                          </span>
                          <span style={css(`font-family:'Instrument Serif',serif;font-size:30px;color:${vm.sd.afterC};transition:color .3s`)}>
                            {vm.sd.after}
                          </span>
                          <span style={css(`font-size:12px;font-weight:600;color:${vm.sd.afterC};white-space:nowrap`)}>
                            {vm.sd.afterSt}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .24s both`)}>
                      <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                        <span>
                          {"Motif"}
                        </span>
                      </div>
                      <div style={css(`display:flex;flex-wrap:wrap;gap:6px`)}>
                        {vm.sd.reasons.map((f, i15) => (
                          <Fragment key={i15}>
                            <button onClick={f.pick} style={css(`height:34px;padding:0 14px;border-radius:999px;font-size:13px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};white-space:nowrap;transition:background .2s,color .2s,border-color .2s`)}>
                              {f.label}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                      {vm.sd.hasRErr && (
                        <>
                          <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                              {"error"}
                            </span>
                            {vm.sd.rErr}
                          </div>
                        </>
                      )}
                    </div>
                    <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .28s both`)}>
                      <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                        <span>
                          {"Note"}
                        </span>
                        <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                          {"Facultatif"}
                        </span>
                      </div>
                      <input value={vm.sd.note} onChange={vm.sd.setNote} placeholder="ex. Bon de livraison n° 2481" style={css(`width:100%;height:46px;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);padding:0 14px;font-size:14px;outline:0;transition:border-color .2s,box-shadow .2s`)} className="skx-f2" />
                    </div>
                    {vm.sd.offWarn && (
                      <>
                        <div style={css(`display:flex;gap:12px;align-items:flex-start;padding:13px 16px;border-radius:14px;background:var(--warn-soft);font-size:12.5px;line-height:1.5;color:var(--ink)`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--warn)`)}>
                            {"cloud_off"}
                          </span>
                          <span>
                            {vm.sd.offTxt}
                          </span>
                        </div>
                      </>
                    )}
                    <div style={css(`border:1px solid var(--line);border-radius:16px`)}>
                      <button onClick={vm.sd.toggleSet} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;text-align:left`)}>
                        <span style={css(`width:34px;height:34px;border-radius:10px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                            {"tune"}
                          </span>
                        </span>
                        <span style={css(`flex:1;min-width:0`)}>
                          <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                            {"Réglages du suivi"}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                            {vm.sd.setSum}
                          </span>
                        </span>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--ink-3);transform:rotate(${vm.sd.setRot}deg);transition:transform .35s cubic-bezier(.3,1.4,.5,1)`)}>
                          {"expand_more"}
                        </span>
                      </button>
                      {vm.sd.setOpen && (
                        <>
                          <div style={css(`padding:4px 16px 16px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:16px;animation:rise .35s cubic-bezier(.22,1,.36,1) both`)}>
                            <button onClick={vm.sd.togTrack} style={css(`display:flex;align-items:center;gap:12px;padding-top:12px;text-align:left`)}>
                              <span style={css(`flex:1`)}>
                                <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                                  {"Suivre le stock de ce produit"}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                  {"Les ventes sont déduites automatiquement"}
                                </span>
                              </span>
                              <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${vm.sd.trkTrack};transition:background .25s`)}>
                                <span style={css(`position:absolute;top:2px;left:${vm.sd.trkX}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                              </span>
                            </button>
                            <div>
                              <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                                <span>
                                  {"Prévenir quand il reste"}
                                </span>
                                <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                                  {"Pour tous les établissements"}
                                </span>
                              </div>
                              <div style={css(`display:flex;gap:10px;align-items:center;flex-wrap:wrap`)}>
                                <label style={css(`display:flex;align-items:center;height:44px;width:120px;border-radius:12px;border:1px solid ${vm.sd.thrBd};background:var(--surface);padding:0 12px;gap:6px`)}>
                                  <input value={vm.sd.thr} onChange={vm.sd.setThr} inputMode="numeric" style={css(`flex:1;min-width:0;border:0;outline:0;background:transparent;font-size:15px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums`)} />
                                </label>
                                <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px`)}>
                                  {vm.sd.units.map((u, i16) => (
                                    <Fragment key={i16}>
                                      <button onClick={u.pick} style={css(`height:34px;padding:0 12px;border-radius:10px;font-size:12.5px;white-space:nowrap;background:${u.bg};color:${u.color};box-shadow:${u.shadow};font-weight:${u.fw};transition:background .25s,color .25s,box-shadow .25s`)}>
                                        {u.label}
                                      </button>
                                    </Fragment>
                                  ))}
                                </div>
                              </div>
                              {vm.sd.hasThrErr && (
                                <>
                                  <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                                      {"error"}
                                    </span>
                                    {vm.sd.thrErr}
                                  </div>
                                </>
                              )}
                            </div>
                            {vm.sd.setDirty && (
                              <>
                                <button onClick={vm.sd.saveSet} style={css(`align-self:flex-start;height:38px;padding:0 16px;border-radius:12px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600;animation:rise .3s ease both`)}>
                                  {"Enregistrer les réglages"}
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                    <div>
                      <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px`)}>
                        <span style={css(`font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
                          {"Derniers mouvements"}
                        </span>
                        <button onClick={vm.sd.toHist} style={css(`font-size:12.5px;font-weight:500;color:var(--accent);display:flex;align-items:center;gap:2px`)}>
                          {"Historique"}
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                            {"arrow_forward"}
                          </span>
                        </button>
                      </div>
                      <div style={css(`margin-top:6px`)}>
                        {vm.sd.moves.map((m, i17) => (
                          <Fragment key={i17}>
                            <div style={css(`display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)`)}>
                              <span style={css(`width:6px;height:6px;border-radius:50%;flex:none;background:${m.tc}`)} />
                              <span style={css(`flex:1;min-width:0`)}>
                                <span style={css(`display:block;font-size:13.5px`)}>
                                  {m.reason}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                  {m.sub}
                                </span>
                              </span>
                              <span style={css(`font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:${m.dc};white-space:nowrap`)}>
                                {m.d}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        {vm.sd.foot && (
          <>
            {vm.sd.confirm && (
              <>
                <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px;align-items:center;flex-wrap:wrap;animation:rise .3s ease both`)}>
                  <span style={css(`flex:1 1 200px;min-width:0`)}>
                    <span style={css(`display:block;font-size:12px;color:var(--ink-3)`)}>
                      {"Confirmer le mouvement"}
                    </span>
                    <span style={css(`display:block;font-size:14px;font-weight:600;margin-top:3px`)}>
                      {vm.sd.cSum}
                    </span>
                  </span>
                  <button onClick={vm.sd.edit} style={css(`height:46px;padding:0 16px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                    {"Modifier"}
                  </button>
                  <button onClick={vm.sd.commit} style={css(`height:46px;padding:0 20px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px;white-space:nowrap`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;animation:${vm.sd.spin}`)}>
                      {vm.sd.cIcon}
                    </span>
                    {vm.sd.cLabel}
                  </button>
                </div>
              </>
            )}
            {vm.sd.noConfirm && (
              <>
                <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px;justify-content:flex-end`)}>
                  <button onClick={vm.closeStock} style={css(`height:46px;padding:0 18px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                    {"Annuler"}
                  </button>
                  <button onClick={vm.sd.check} style={css(`height:46px;padding:0 20px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px;white-space:nowrap`)}>
                    {"Continuer"}
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                      {"arrow_forward"}
                    </span>
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
