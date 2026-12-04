// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { PosVM } from './posVm';

export const PosViewCss = `.posx-a0:active { transform:scale(.97) !important; }
.posx-a1:active { transform:scale(.95) !important; }
.posx-a2:active { transform:scale(.9) !important; }
.posx-a3:active { transform:scale(.96) !important; }
.posx-a4:active { transform:scale(0.975) !important; }
.posx-a5:active { transform:scale(0.96) !important; box-shadow:none !important; }
.posx-a6:active { transform:scale(.93) !important; }
.posx-a7:active { background:var(--sunken) !important; }
.posx-a8:active { transform:scale(.94) !important; }
.posx-a9:active { transform:scale(.985) !important; }
.posx-a10:active { background:var(--line) !important; }
.posx-a11:active { transform:scale(.975) !important; }
.posx-a12:active { background:var(--accentSoft) !important; }
.posx-a13:active { transform:scale(.92) !important; }
.posx-a14:active { transform:scale(.98) !important; }
.posx-f15:focus { background:var(--raised) !important; box-shadow:inset 0 0 0 2px var(--accent) !important; }
.posx-a16:active { background:var(--dangerSoft) !important; }
.posx-f17:focus { outline:none !important; }
.posx-a18:active { background:var(--canvas) !important; }
.posx-f19:focus { outline:none !important; box-shadow:inset 0 0 0 2px var(--accent) !important; }
.posx-a20:active { transform:scale(.93) !important; background:var(--sunken) !important; }
.posx-h21:hover { box-shadow:var(--shRaised) !important; }`;

export function PosView({ vm }: { vm: PosVM }) {
  return (
    <div ref={vm.stageRef} data-screen-label="Prise de commande" style={css(`position:absolute;inset:0;background:var(--canvas);overflow:hidden;display:flex;`)}>
      <main style={css(`position:relative;flex:1;min-width:0;display:flex;flex-direction:column;`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 18px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button onClick={vm.openSearch} aria-label="Rechercher un produit" style={css(`margin-left:22px;flex:0 1 360px;min-width:0;height:46px;border-radius:23px;background:${vm.searchBg};box-shadow:${vm.searchShadow};display:flex;align-items:center;gap:10px;padding:0 6px 0 16px;transition:background-color 220ms ease, box-shadow 220ms ease;`)}>
            <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;`)}>
              <circle cx="11" cy="11" r="6.5" />
              <path d="M16 16l4.5 4.5" />
            </svg>
            <span style={css(`flex:1;min-width:0;display:flex;align-items:center;font-size:14.5px;overflow:hidden;white-space:nowrap;`)}>
              {vm.hasQuery && (
                <>
                  <span style={css(`font-weight:500;color:var(--ink);`)}>
                    {vm.search}
                  </span>
                </>
              )}
              {vm.searchOpen && (
                <>
                  <span style={css(`width:2px;height:20px;border-radius:1px;background:var(--accent);margin:0 6px 0 1px;flex:none;animation:caret 1s steps(1) infinite;`)} />
                </>
              )}
              {vm.showPlaceholder && (
                <>
                  <span style={css(`color:var(--ink2);`)}>
                    {"Rechercher un produit…"}
                  </span>
                </>
              )}
            </span>
            {vm.searchOpen && (
              <>
                <span role="button" onClick={vm.closeSearch} style={css(`flex:none;height:34px;padding:0 13px;border-radius:17px;background:var(--sunken);font-size:12.5px;font-weight:600;display:grid;place-items:center;`)}>
                  {"Fermer"}
                </span>
              </>
            )}
          </button>
          <div style={css(`flex:1;`)} />
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div style={css(`flex:none;display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding:4px 30px 16px 30px;`)}>
          <div data-title="1" style={css(`display:flex;align-items:baseline;gap:14px;min-width:0;`)}>
            <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
              {vm.title}
            </h1>
            <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
              {vm.subtitle}
            </span>
          </div>
          <div style={css(`display:flex;align-items:center;gap:8px;color:var(--ink2);font-size:12.5px;padding-bottom:4px;white-space:nowrap;`)}>
            <span style={css(`width:16px;height:16px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--ink2), inset 0 0 0 5px var(--canvas), inset 0 0 0 8px var(--ink2);`)} />
            <span>
              {vm.hint}
            </span>
          </div>
        </div>
        <div ref={vm.gridScrollRef} style={css(`flex:1;min-height:0;overflow-y:auto;padding:2px 24px ${vm.gridPad}px 24px;-webkit-mask-image:linear-gradient(to bottom, #000 0, #000 calc(100% - 108px), transparent calc(100% - 64px));mask-image:linear-gradient(to bottom, #000 0, #000 calc(100% - 108px), transparent calc(100% - 64px));`)}>
          <div ref={vm.gridRef} style={css(`display:grid;grid-template-columns:repeat(${vm.cols}, minmax(0, 1fr));grid-auto-rows:${vm.rowH}px;gap:${vm.gridGap}px;transition:gap 300ms ease;`)}>
            {vm.tiles.map((p, i0) => (
              <Fragment key={i0}>
                {p.sig && (
                  <>
                    <div role="button" tabIndex={0} data-tile={p.id} aria-label={p.aria} onClick={p.tap} onPointerDown={p.down} onPointerUp={p.up} onPointerLeave={p.up} onPointerCancel={p.up} onContextMenu={vm.prevent} style={css(`position:relative;grid-column:span 2;border-radius:20px;background:${p.sigBg};color:#FBF6EF;padding:16px 18px 14px 20px;display:flex;flex-direction:column;overflow:hidden;cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:manipulation;box-shadow:var(--shTile);opacity:${p.op};transition:transform 150ms cubic-bezier(.2,.8,.2,1), opacity 220ms ease;`)} className="posx-a4">
                      <span style={css(`position:absolute;right:-50px;top:-70px;width:230px;height:230px;border-radius:50%;background:rgba(255,255,255,0.07);`)} />
                      <span style={css(`position:absolute;right:70px;bottom:-100px;width:160px;height:160px;border-radius:50%;background:rgba(255,255,255,0.05);`)} />
                      <span style={css(`position:relative;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;opacity:.85;`)}>
                        {"Signature de la maison"}
                      </span>
                      <span style={css(`position:relative;margin-top:7px;font-family:'Newsreader',serif;font-size:27px;line-height:1.02;letter-spacing:-0.015em;max-width:300px;`)}>
                        {p.name}
                      </span>
                      <span style={css(`position:relative;margin-top:5px;font-size:12.5px;opacity:.88;max-width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {p.desc}
                      </span>
                      <span style={css(`position:relative;margin-top:auto;display:flex;align-items:baseline;gap:3px;`)}>
                        <span style={css(`font-size:17px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                          {p.price}
                        </span>
                        <span style={css(`font-size:11px;font-weight:500;opacity:.85;`)}>
                          {"DT"}
                        </span>
                        {p.out && (
                          <>
                            <span style={css(`margin-left:10px;font-size:11.5px;font-weight:600;letter-spacing:.02em;padding:3px 8px;border-radius:8px;background:rgba(255,255,255,0.16);`)}>
                              {"Épuisé"}
                            </span>
                          </>
                        )}
                      </span>
                      {p.inCart && (
                        <>
                          <span data-badge={p.id} style={css(`position:absolute;top:12px;right:12px;min-width:26px;height:26px;padding:0 7px;border-radius:13px;background:#FBF6EF;color:#211D19;font-size:13px;font-weight:600;display:grid;place-items:center;font-variant-numeric:tabular-nums;`)}>
                            {p.count}
                          </span>
                        </>
                      )}
                    </div>
                  </>
                )}
                {p.reg && (
                  <>
                    <div role="button" tabIndex={0} data-tile={p.id} aria-label={p.aria} onClick={p.tap} onPointerDown={p.down} onPointerUp={p.up} onPointerLeave={p.up} onPointerCancel={p.up} onContextMenu={vm.prevent} style={css(`position:relative;border-radius:20px;background:${p.bg};box-shadow:var(--shTile);padding:14px 14px 13px 16px;display:flex;flex-direction:column;min-width:0;cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:manipulation;opacity:${p.op};transition:transform 150ms cubic-bezier(.2,.8,.2,1), box-shadow 150ms ease, opacity 220ms ease;`)} className="posx-a5">
                      <span style={css(`font-size:15.5px;font-weight:600;letter-spacing:-0.012em;line-height:1.22;padding-right:28px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;`)}>
                        {p.name}
                      </span>
                      <span style={css(`margin-top:4px;font-size:12.5px;line-height:1.3;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {p.desc}
                      </span>
                      <span style={css(`margin-top:auto;display:flex;align-items:baseline;justify-content:space-between;gap:6px;`)}>
                        <span style={css(`display:flex;align-items:baseline;gap:3px;`)}>
                          <span style={css(`font-size:17px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-0.01em;`)}>
                            {p.price}
                          </span>
                          <span style={css(`font-size:11px;font-weight:500;color:var(--ink2);`)}>
                            {"DT"}
                          </span>
                        </span>
                        {p.req && (
                          <>
                            <span style={css(`font-size:11.5px;font-weight:600;color:var(--accentInk);letter-spacing:.01em;`)}>
                              {"Au choix"}
                            </span>
                          </>
                        )}
                        {p.skLow && (
                          <>
                            <span style={css(`display:flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;color:var(--accentInk);letter-spacing:.01em;white-space:nowrap;`)}>
                              <span style={css(`width:6px;height:6px;border-radius:50%;background:var(--accent);`)} />
                              {p.skTxt}
                            </span>
                          </>
                        )}
                        {p.out && (
                          <>
                            <span style={css(`font-size:11.5px;font-weight:600;color:var(--ink2);letter-spacing:.01em;`)}>
                              {"Épuisé"}
                            </span>
                          </>
                        )}
                      </span>
                      {p.inCart && (
                        <>
                          <span data-badge={p.id} style={css(`position:absolute;top:11px;right:11px;min-width:26px;height:26px;padding:0 7px;border-radius:13px;background:var(--accent);color:var(--onAccent);font-size:13px;font-weight:600;display:grid;place-items:center;font-variant-numeric:tabular-nums;`)}>
                            {p.count}
                          </span>
                        </>
                      )}
                    </div>
                  </>
                )}
              </Fragment>
            ))}
          </div>
          {vm.noResults && (
            <>
              <div style={css(`padding:70px 0;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;`)}>
                <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:26px;`)}>
                  {"Aucun produit pour « "}
                  {vm.search}
                  {" »"}
                </span>
                <span style={css(`font-size:13.5px;color:var(--ink2);`)}>
                  {"Essayez « thé », « jus », « brik » ou « croissant »."}
                </span>
              </div>
            </>
          )}
        </div>
        <nav ref={vm.dockRef} aria-label="Navigation" style={css(`position:absolute;left:20px;right:${vm.dockRight};bottom:14px;height:68px;border-radius:24px;background:var(--dock);box-shadow:0 20px 40px -20px rgba(30,20,10,0.6);padding:6px;display:flex;gap:2px;z-index:5;transform:translateY(${vm.dockY});transition:transform 340ms cubic-bezier(.2,.9,.25,1), right 400ms cubic-bezier(.3,.9,.25,1);`)}>
          <span style={css(`position:absolute;top:6px;bottom:6px;left:calc(6px + ${vm.dockI} * ((100% - ${vm.dockSub}px) / ${vm.dockN} + 2px));width:calc((100% - ${vm.dockSub}px) / ${vm.dockN});border-radius:18px;background:var(--accent);opacity:${vm.dockOp};transition:left 360ms cubic-bezier(.3,.9,.25,1), width 360ms cubic-bezier(.3,.9,.25,1), opacity 200ms ease;`)} />
          {vm.cats.map((c, i1) => (
            <Fragment key={i1}>
              <button data-dock={c.id} onClick={c.tap} aria-pressed={c.on} style={css(`position:relative;flex:1;min-width:0;border-radius:18px;display:flex;align-items:center;justify-content:center;gap:9px;color:${c.color};font-size:14.5px;font-weight:600;letter-spacing:-0.005em;transition:color 220ms ease, transform 140ms ease;`)} className="posx-a1">
                <span style={css(`width:7px;height:7px;border-radius:50%;background:${c.dot};flex:none;transition:background-color 220ms ease;`)} />
                <span style={css(`white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;`)}>
                  {c.name}
                </span>
              </button>
            </Fragment>
          ))}
        </nav>
        <div aria-label="Clavier" style={css(`position:absolute;left:20px;right:20px;bottom:14px;height:252px;border-radius:26px;background:var(--dock);padding:14px;display:flex;flex-direction:column;gap:7px;z-index:6;box-shadow:0 20px 50px -20px rgba(30,20,10,0.6);transform:translateY(${vm.kbY});transition:transform 340ms cubic-bezier(.2,.9,.25,1);`)}>
          {vm.kbRows.map((row, i2) => (
            <Fragment key={i2}>
              <div style={css(`display:flex;gap:7px;flex:1;`)}>
                {row.keys.map((k, i3) => (
                  <Fragment key={i3}>
                    <button onClick={k.tap} aria-label={k.aria} style={css(`flex:${k.flex};min-width:0;border-radius:13px;background:${k.bg};color:${k.color};font-size:${k.size};font-weight:500;display:grid;place-items:center;transition:transform 100ms ease;`)} className="posx-a6">
                      {k.label}
                    </button>
                  </Fragment>
                ))}
              </div>
            </Fragment>
          ))}
        </div>
        <section aria-label="Plan de salle" style={css(`position:absolute;inset:0;z-index:8;background:var(--canvas);display:flex;flex-direction:column;padding:22px 24px 22px 26px;opacity:${vm.tdOp};transform:translateX(${vm.tdX});pointer-events:${vm.tdPE};transition:opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1);`)}>
          <div style={css(`display:flex;align-items:center;gap:14px;margin-bottom:16px;`)}>
            <div style={css(`flex:1;min-width:0;`)}>
              <h2 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:38px;line-height:1;letter-spacing:-0.025em;`)}>
                {"Plan de salle"}
              </h2>
              <p style={css(`margin:7px 0 0;font-size:13.5px;color:var(--ink2);`)}>
                {"Touchez une table libre pour l’attribuer à la commande n° "}
                {vm.orderNoStr}
                {"."}
              </p>
            </div>
            <div style={css(`display:flex;align-items:center;gap:2px;background:var(--surface);border-radius:18px;padding:4px;box-shadow:var(--shTile);`)}>
              <button onClick={vm.coversDec} aria-label="Moins de couverts" style={css(`width:48px;height:48px;border-radius:14px;display:grid;place-items:center;`)} className="posx-a7">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                  <path d="M5 12h14" />
                </svg>
              </button>
              <div style={css(`display:flex;flex-direction:column;align-items:center;min-width:74px;line-height:1.1;`)}>
                <span data-covers="1" style={css(`font-size:20px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                  {vm.covers}
                </span>
                <span style={css(`font-size:11px;color:var(--ink2);`)}>
                  {"couverts"}
                </span>
              </div>
              <button onClick={vm.coversInc} aria-label="Plus de couverts" style={css(`width:48px;height:48px;border-radius:14px;display:grid;place-items:center;`)} className="posx-a7">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            </div>
            <button onClick={vm.closeTables} aria-label="Fermer le plan" style={css(`width:56px;height:56px;border-radius:18px;background:var(--surface);box-shadow:var(--shTile);display:grid;place-items:center;`)} className="posx-a8">
              <svg width="20" height="20" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div style={css(`display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:14px;`)}>
            <div style={css(`position:relative;display:grid;grid-template-columns:repeat(${vm.zoneN}, minmax(0, 1fr));width:${vm.zoneW}px;height:52px;padding:4px;border-radius:18px;background:var(--sunken);`)}>
              <span style={css(`position:absolute;top:4px;bottom:4px;left:${vm.zoneThumb};width:calc((100% - 8px) / ${vm.zoneN});border-radius:14px;background:var(--raised);box-shadow:var(--shTile);transition:left 340ms cubic-bezier(.3,.9,.25,1);`)} />
              {vm.zones.map((z, i4) => (
                <Fragment key={i4}>
                  <button onClick={z.tap} aria-pressed={z.on} style={css(`position:relative;border-radius:14px;display:flex;align-items:baseline;justify-content:center;gap:7px;color:${z.color};transition:color 200ms ease;`)}>
                    <span style={css(`font-size:14.5px;font-weight:600;`)}>
                      {z.name}
                    </span>
                    <span style={css(`font-size:12px;font-weight:500;color:var(--ink2);`)}>
                      {z.info}
                    </span>
                  </button>
                </Fragment>
              ))}
            </div>
            <div style={css(`display:flex;align-items:center;gap:18px;font-size:12.5px;color:var(--ink2);`)}>
              <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--raised);box-shadow:var(--shTile);`)} />
                {"Libre"}
              </span>
              <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--accentSoft);`)} />
                {"Occupée"}
              </span>
              <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--okSoft);`)} />
                {"Réservée"}
              </span>
              <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--accent);`)} />
                {"Cette commande"}
              </span>
            </div>
          </div>
          <div ref={vm.floorRef} style={css(`position:relative;flex:1;min-height:0;border-radius:28px;background:var(--sunken);overflow:hidden;`)}>
            <div data-tdplan="1" style={css(`position:absolute;left:0;top:0;width:920px;height:550px;transform-origin:0 0;transform:scale(${vm.tdK});`)}>
              {vm.decor.map((d, i5) => (
                <Fragment key={i5}>
                  <div style={css(`position:absolute;left:${d.x}px;top:${d.y}px;width:${d.w}px;height:${d.h}px;border-radius:${d.r};background:${d.bg};`)}>
                    <span style={css(`position:absolute;left:${d.lx};top:${d.ly};transform:${d.lt};writing-mode:${d.wm};font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);white-space:nowrap;`)}>
                      {d.label}
                    </span>
                  </div>
                </Fragment>
              ))}
              {vm.seats.map((c, i6) => (
                <Fragment key={i6}>
                  <span style={css(`position:absolute;left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;border-radius:5px;background:${c.bg};transform:rotate(${c.rot}deg);transition:background-color 220ms ease;`)} />
                </Fragment>
              ))}
              {vm.tables.map((t, i7) => (
                <Fragment key={i7}>
                  <button data-t={t.n} onClick={t.tap} aria-label={t.aria} style={css(`position:absolute;left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;border-radius:${t.r};background:${t.bg};color:${t.color};box-shadow:${t.shadow};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;transition:background-color 220ms ease, color 220ms ease, transform 140ms ease;`)} className="posx-a8">
                    <span style={css(`font-size:22px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;line-height:1.1;`)}>
                      {t.n}
                    </span>
                    <span style={css(`font-size:11.5px;font-weight:500;color:${t.subColor};white-space:nowrap;`)}>
                      {t.sub}
                    </span>
                  </button>
                </Fragment>
              ))}
            </div>
          </div>
        </section>
      </main>
      <aside aria-label="Ticket de commande" style={css(`width:var(--ov-aside, 380px);flex:none;margin:10px 10px 10px 0;border-radius:26px;background:var(--surface);box-shadow:var(--shTicket);display:flex;flex-direction:column;overflow:hidden;position:relative;`)}>
        <div style={css(`padding:18px 14px 0 22px;display:flex;align-items:flex-end;justify-content:space-between;`)}>
          <div style={css(`display:flex;flex-direction:column;gap:3px;`)}>
            <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
              {"Commande"}
            </span>
            <span style={css(`font-family:'Newsreader',serif;font-size:31px;line-height:1;letter-spacing:-0.015em;`)}>
              {"N° "}
              {vm.orderNoStr}
            </span>
          </div>
          <button data-pos-clear="1" onClick={vm.clearOrder} aria-label="Vider la commande" style={css(`height:44px;padding:0 14px;border-radius:14px;color:var(--ink2);font-size:13px;font-weight:500;display:flex;align-items:center;gap:7px;opacity:${vm.clearOp};transition:opacity 200ms ease, background-color 160ms ease;`)} className="posx-a7">
            <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;`)}>
              <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
            </svg>
            {" Vider "}
          </button>
        </div>
        <div style={css(`padding:14px 14px 0;display:flex;flex-direction:column;gap:10px;`)}>
          <div style={css(`position:relative;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));height:50px;padding:4px;border-radius:17px;background:var(--sunken);`)}>
            <span style={css(`position:absolute;top:4px;bottom:4px;left:${vm.modeThumb};width:calc((100% - 8px) / 3);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);transition:left 340ms cubic-bezier(.3,.9,.25,1);`)} />
            {vm.modes.map((m, i8) => (
              <Fragment key={i8}>
                <button data-pos-mode={m.id} onClick={m.tap} aria-pressed={m.on} style={css(`position:relative;border-radius:13px;font-size:14px;font-weight:600;color:${m.color};text-align:center;transition:color 200ms ease;`)}>
                  {m.label}
                </button>
              </Fragment>
            ))}
          </div>
          {vm.isSurplace && (
            <>
              <button data-ctx="1" onClick={vm.openTables} style={css(`width:100%;height:62px;border-radius:18px;background:var(--sunken);display:flex;align-items:center;gap:12px;padding:0 12px 0 9px;text-align:left;transition:transform 140ms ease;`)} className="posx-a9">
                <span data-tablenum="1" style={css(`width:44px;height:44px;flex:none;border-radius:13px;background:${vm.tableNumBg};color:${vm.tableNumColor};display:grid;place-items:center;font-family:'Newsreader',serif;font-size:24px;line-height:1;`)}>
                  {vm.tableNum}
                </span>
                <span style={css(`display:flex;flex-direction:column;flex:1;min-width:0;gap:1px;`)}>
                  <span style={css(`font-size:15px;font-weight:600;`)}>
                    {vm.tableTitle}
                  </span>
                  <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                    {vm.tableSub}
                  </span>
                </span>
                <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                  {vm.tableAction}
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>
            </>
          )}
          {vm.isEmporter && (
            <>
              <div data-ctx="1" style={css(`display:flex;gap:8px;height:62px;`)}>
                <label style={css(`flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;background:var(--sunken);border-radius:18px;padding:0 16px;cursor:text;`)}>
                  <span style={css(`font-size:11.5px;color:var(--ink2);`)}>
                    {"Client"}
                  </span>
                  <input value={vm.custName} onChange={vm.onCustName} placeholder="Nom (facultatif)" aria-label="Nom du client" style={css(`width:100%;font-size:15px;font-weight:600;padding:0;`)} />
                </label>
                <button onClick={vm.cyclePickup} style={css(`width:122px;flex:none;border-radius:18px;background:var(--sunken);display:flex;flex-direction:column;align-items:flex-start;justify-content:center;padding:0 14px;`)} className="posx-a0">
                  <span style={css(`font-size:11.5px;color:var(--ink2);`)}>
                    {"Retrait"}
                  </span>
                  <span style={css(`font-size:15px;font-weight:600;white-space:nowrap;`)}>
                    {vm.pickupLabel}
                  </span>
                </button>
              </div>
            </>
          )}
          {vm.isComptoir && (
            <>
              <div data-ctx="1" style={css(`height:62px;border-radius:18px;background:var(--sunken);display:flex;align-items:center;gap:12px;padding:0 12px 0 9px;`)}>
                <span style={css(`width:44px;height:44px;flex:none;border-radius:13px;background:var(--ink);color:var(--canvas);display:grid;place-items:center;font-family:'Newsreader',serif;font-size:23px;line-height:1;`)}>
                  {vm.counterNo}
                </span>
                <span style={css(`display:flex;flex-direction:column;flex:1;min-width:0;gap:1px;`)}>
                  <span style={css(`font-size:15px;font-weight:600;`)}>
                    {"Retrait n° "}
                    {vm.counterNo}
                  </span>
                  <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                    {"Appel sur l’écran du comptoir"}
                  </span>
                </span>
                <span style={css(`font-size:11.5px;font-weight:600;color:var(--accentInk);background:var(--accentSoft);padding:6px 9px;border-radius:9px;white-space:nowrap;`)}>
                  {"Payer d’abord"}
                </span>
              </div>
            </>
          )}
        </div>
        <div ref={vm.listRef} style={css(`position:relative;flex:1;min-height:0;overflow-y:auto;padding:12px 10px 8px;display:flex;flex-direction:column;`)}>
          {vm.isEmpty && (
            <>
              <div style={css(`flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:8px;padding:0 44px;`)}>
                <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:27px;line-height:1.1;`)}>
                  {"Ticket vierge"}
                </span>
                <span style={css(`font-size:13.5px;color:var(--ink2);line-height:1.45;text-wrap:pretty;`)}>
                  {"Touchez un produit pour l’ajouter. Maintenez-le pour le personnaliser."}
                </span>
              </div>
            </>
          )}
          {vm.lines.map((l, i9) => (
            <Fragment key={i9}>
              <div data-line={l.id} style={css(`position:relative;overflow:hidden;padding-bottom:4px;flex:none;`)}>
                <div style={css(`position:relative;`)}>
                  <div style={css(`position:absolute;inset:0;border-radius:18px;background:var(--danger);color:#FFF8F4;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-right:22px;font-size:14px;font-weight:600;opacity:0;`)}>
                    <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
                    </svg>
                    {" Retirer "}
                  </div>
                  <div data-card={l.id} onPointerDown={l.down} onClick={l.tap} style={css(`position:relative;border-radius:18px;background:${l.bg};box-shadow:${l.shadow};touch-action:pan-y;user-select:none;-webkit-user-select:none;cursor:pointer;transition:background-color 220ms ease, box-shadow 220ms ease;`)}>
                    <div style={css(`display:grid;grid-template-columns:36px minmax(0, 1fr) auto;gap:12px;align-items:start;padding:12px 12px 12px 10px;`)}>
                      <span style={css(`height:36px;border-radius:11px;background:var(--sunken);display:grid;place-items:center;overflow:hidden;`)}>
                        <span data-qty={l.id} style={css(`font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                          {l.qty}
                        </span>
                      </span>
                      <div style={css(`display:flex;flex-direction:column;gap:3px;min-width:0;padding-top:1px;`)}>
                        <span style={css(`font-size:15px;font-weight:600;letter-spacing:-0.01em;line-height:1.25;`)}>
                          {l.name}
                        </span>
                        {l.hasMods && (
                          <>
                            <span style={css(`font-size:12.5px;color:var(--ink2);line-height:1.35;`)}>
                              {l.mods}
                            </span>
                          </>
                        )}
                        {l.hasNote && (
                          <>
                            <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:14.5px;color:var(--accentInk);line-height:1.3;`)}>
                              {l.note}
                            </span>
                          </>
                        )}
                      </div>
                      <div style={css(`display:flex;flex-direction:column;align-items:flex-end;gap:5px;padding-top:1px;`)}>
                        <span style={css(`font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                          {l.total}
                        </span>
                        <span data-status={l.id} style={css(`display:flex;align-items:center;gap:5px;font-size:11.5px;font-weight:500;color:${l.statusColor};white-space:nowrap;`)}>
                          <span style={css(`width:6px;height:6px;border-radius:50%;background:${l.statusColor};`)} />
                          {l.status}
                          {" "}
                        </span>
                      </div>
                    </div>
                    {l.expanded && (
                      <>
                        <div data-ctrl={l.id} style={css(`display:flex;align-items:center;gap:8px;padding:0 12px 12px 10px;overflow:hidden;`)}>
                          <div style={css(`display:flex;align-items:center;background:var(--sunken);border-radius:14px;height:48px;flex:none;`)}>
                            <button onClick={l.dec} aria-label="Diminuer la quantité" style={css(`width:48px;height:48px;display:grid;place-items:center;border-radius:14px;`)} className="posx-a10">
                              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                                <path d="M5 12h14" />
                              </svg>
                            </button>
                            <span style={css(`min-width:26px;text-align:center;font-weight:600;font-size:16px;font-variant-numeric:tabular-nums;`)}>
                              {l.qty}
                            </span>
                            <button onClick={l.inc} aria-label="Augmenter la quantité" style={css(`width:48px;height:48px;display:grid;place-items:center;border-radius:14px;`)} className="posx-a10">
                              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                                <path d="M12 5v14M5 12h14" />
                              </svg>
                            </button>
                          </div>
                          <button data-ledit={l.id} onClick={l.edit} style={css(`height:48px;padding:0 14px;border-radius:14px;background:var(--sunken);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:7px;white-space:nowrap;min-width:0;`)} className="posx-a3">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M4 20h4L19 9l-4-4L4 16z" />
                            </svg>
                            <span style={css(`overflow:hidden;text-overflow:ellipsis;`)}>
                              {"Personnaliser"}
                            </span>
                          </button>
                          <button onClick={l.del} aria-label="Retirer l’article" style={css(`margin-left:auto;width:48px;height:48px;flex:none;border-radius:14px;background:var(--dangerSoft);color:var(--dangerInk);display:grid;place-items:center;`)} className="posx-a8">
                            <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
                            </svg>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Fragment>
          ))}
        </div>
        <div style={css(`padding:13px 22px 14px;display:flex;flex-direction:column;gap:5px;box-shadow:0 -1px 0 var(--line);`)}>
          <div style={css(`display:flex;justify-content:space-between;font-size:12.5px;color:var(--ink2);`)}>
            <span>
              {vm.itemsLabel}
            </span>
            <span style={css(`font-variant-numeric:tabular-nums;`)}>
              {"dont "}
              {vm.taxLabel}
              {" · "}
              {vm.tva}
            </span>
          </div>
          <div style={css(`display:flex;justify-content:space-between;align-items:baseline;`)}>
            <span style={css(`font-size:15px;font-weight:600;`)}>
              {"Total"}
            </span>
            <span ref={vm.totalRef} style={css(`display:flex;align-items:baseline;gap:5px;`)}>
              <span style={css(`font-family:'Newsreader',serif;font-size:38px;line-height:1;letter-spacing:-0.025em;font-variant-numeric:tabular-nums lining-nums;`)}>
                {vm.total}
              </span>
              <span style={css(`font-size:13px;font-weight:600;color:var(--ink2);`)}>
                {"DT"}
              </span>
            </span>
          </div>
        </div>
        <div style={css(`display:grid;grid-template-columns:126px minmax(0, 1fr);gap:9px;padding:0 12px 12px;`)}>
          <button data-pos-send="1" onClick={vm.send} aria-label="Envoyer en préparation" style={css(`height:64px;border-radius:20px;background:${vm.sendBg};color:${vm.sendColor};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;opacity:${vm.sendOp};transition:background-color 240ms ease, color 240ms ease, opacity 200ms ease, transform 140ms ease;`)} className="posx-a3">
            <span style={css(`display:flex;align-items:center;gap:7px;font-size:15px;font-weight:600;`)}>
              {" "}
              {vm.sendLabel}
              {" "}
              {vm.sendHasCount && (
                <>
                  <span style={css(`min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:var(--accent);color:var(--onAccent);font-size:12px;display:grid;place-items:center;font-variant-numeric:tabular-nums;`)}>
                    {vm.sendCount}
                  </span>
                </>
              )}
            </span>
            <span style={css(`font-size:11.5px;font-weight:500;opacity:.85;`)}>
              {vm.sendSub}
            </span>
          </button>
          <button data-pos-pay="1" ref={vm.payBtnRef} onClick={vm.openCo} style={css(`height:64px;border-radius:20px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;justify-content:space-between;padding:0 18px 0 22px;opacity:${vm.payOp};box-shadow:0 12px 26px -14px var(--accent);transition:opacity 200ms ease, transform 140ms ease;`)} className="posx-a11">
            <span style={css(`font-size:16px;font-weight:600;`)}>
              {"Encaisser"}
            </span>
            <span style={css(`display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
              {" "}
              {vm.total}
              {" DT "}
              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </span>
          </button>
        </div>
      </aside>
      <section ref={vm.flRef} data-screen-label="Tables & Salle" aria-label="Tables et salle" style={css(`position:absolute;inset:0;z-index:3;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.flOp};transform:translateX(${vm.flX});visibility:${vm.flVis};pointer-events:${vm.flPE};transition:${vm.flTrans};`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div data-fltitle="1" style={css(`flex:none;display:flex;align-items:center;gap:16px;padding:2px 24px 12px 30px;min-width:0;`)}>
          <div style={css(`display:flex;align-items:baseline;gap:14px;flex:1;min-width:0;`)}>
            <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
              {"Tables & Salle"}
            </h1>
            <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
              {vm.flSub}
            </span>
          </div>
          <div role="group" aria-label="Mode" style={css(`position:relative;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));width:330px;height:52px;padding:4px;border-radius:18px;background:var(--sunken);flex:none;`)}>
            <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:${vm.flModeThumb};width:calc((100% - 8px) / 2);border-radius:14px;background:var(--raised);box-shadow:var(--shTile);transition:left 380ms cubic-bezier(.3,.9,.25,1);`)} />
            <button data-flsvc="1" onClick={vm.flToService} aria-pressed={vm.flIsSvc} style={css(`position:relative;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:14.5px;font-weight:600;color:${vm.flSvcColor};transition:color 200ms ease;`)}>
              {"Service"}
            </button>
            <button data-fledit="1" onClick={vm.flToEdit} aria-pressed={vm.flIsEdit} style={css(`position:relative;border-radius:14px;display:flex;align-items:center;justify-content:center;gap:7px;font-size:14.5px;font-weight:600;color:${vm.flEditColor};transition:color 200ms ease;`)}>
              {vm.flEditLocked && (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                  </svg>
                </>
              )}
              {" Configuration "}
            </button>
          </div>
        </div>
        <div style={css(`flex:none;display:flex;align-items:center;gap:10px;padding:0 24px 12px 24px;min-width:0;`)}>
          <div data-fltabs="1" style={css(`display:flex;gap:4px;padding:4px;border-radius:18px;background:var(--sunken);min-width:0;overflow-x:auto;`)}>
            {vm.flTabs.map((z, i10) => (
              <Fragment key={i10}>
                <button onClick={z.tap} aria-pressed={z.on} style={css(`flex:none;height:44px;padding:0 18px;border-radius:14px;background:${z.bg};box-shadow:${z.sh};display:flex;align-items:baseline;gap:8px;color:${z.color};white-space:nowrap;transition:background-color 240ms ease, box-shadow 240ms ease, color 200ms ease, transform 120ms ease;`)} className="posx-a0">
                  <span style={css(`font-size:14.5px;font-weight:600;`)}>
                    {z.name}
                  </span>
                  <span style={css(`font-size:12px;font-weight:500;color:var(--ink2);`)}>
                    {z.info}
                  </span>
                </button>
              </Fragment>
            ))}
          </div>
          {vm.flIsEdit && (
            <>
              <button onClick={vm.flAddSpace} style={css(`flex:none;height:52px;padding:0 16px 0 13px;border-radius:18px;color:var(--accentInk);display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="posx-a12">
                <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                  <path d="M12 5v14M5 12h14" />
                </svg>
                {"Espace"}
              </button>
            </>
          )}
          <span style={css(`flex:1;`)} />
          {vm.flIsSvc && (
            <>
              <div style={css(`display:flex;align-items:center;gap:16px;font-size:12.5px;color:var(--ink2);flex:none;`)}>
                <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                  <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--raised);box-shadow:var(--shTile);`)} />
                  {"Libre"}
                </span>
                <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                  <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--accentSoft);`)} />
                  {"Occupée"}
                </span>
                <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                  <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--ink);`)} />
                  {"Addition demandée"}
                </span>
                <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                  <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--okSoft);`)} />
                  {"Réservée"}
                </span>
                <span style={css(`display:flex;align-items:center;gap:7px;`)}>
                  <span style={css(`width:14px;height:14px;border-radius:5px;background:var(--raised);box-shadow:0 0 0 2px var(--canvas), 0 0 0 4px var(--accent);`)} />
                  {"En caisse"}
                </span>
              </div>
            </>
          )}
        </div>
        <div ref={vm.flBoxRef} style={css(`position:relative;flex:1;min-height:0;margin:0 24px 22px 24px;`)}>
          <div onClick={vm.flCanvasTap} style={css(`position:absolute;left:0;top:0;bottom:0;right:${vm.fl.R}px;border-radius:28px;background:var(--sunken);overflow:hidden;transition:right 440ms cubic-bezier(.2,.9,.25,1);`)}>
            <div ref={vm.flPlanRef} style={css(`position:absolute;left:0;top:0;width:920px;height:550px;transform-origin:0 0;transform:translate(${vm.fl.tx}px, ${vm.fl.ty}px) scale(${vm.fl.k});transition:transform 440ms cubic-bezier(.2,.9,.25,1);`)}>
              <span aria-hidden="true" style={css(`position:absolute;inset:0;border-radius:18px;background-image:radial-gradient(circle, var(--ink3) 1.3px, transparent 1.8px);background-size:20px 20px;background-position:-10px -10px;opacity:${vm.fl.gridOp};transition:opacity 400ms ease;pointer-events:none;`)} />
              {vm.flDecor.map((d, i11) => (
                <Fragment key={i11}>
                  <div style={css(`position:absolute;left:${d.x}px;top:${d.y}px;width:${d.w}px;height:${d.h}px;border-radius:${d.r};background:${d.bg};pointer-events:none;`)}>
                    <span style={css(`position:absolute;left:${d.lx};top:${d.ly};transform:${d.lt};writing-mode:${d.wm};font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);white-space:nowrap;`)}>
                      {d.label}
                    </span>
                  </div>
                </Fragment>
              ))}
              <span ref={vm.flGhostRef} aria-hidden="true" style={css(`position:absolute;display:none;border-radius:20px;background:var(--accentSoft);box-shadow:inset 0 0 0 2px var(--accent);opacity:.75;pointer-events:none;transition:left 120ms ease, top 120ms ease;`)} />
              {vm.flTables.map((t, i12) => (
                <Fragment key={i12}>
                  <button data-ft={t.id} onClick={t.tap} onPointerDown={t.down} aria-label={t.aria} aria-pressed={t.sel} style={css(`position:absolute;left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;touch-action:${t.touch};opacity:${t.op};cursor:${t.cursor};transition:width 240ms cubic-bezier(.2,.9,.25,1), height 240ms cubic-bezier(.2,.9,.25,1), opacity 280ms ease;`)}>
                    {t.seats.map((c, i13) => (
                      <Fragment key={i13}>
                        <span style={css(`position:absolute;left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;border-radius:5px;background:${c.bg};opacity:${c.op};transform:rotate(${c.rot}deg);transition:left 240ms cubic-bezier(.2,.9,.25,1), top 240ms cubic-bezier(.2,.9,.25,1), background-color 260ms ease;pointer-events:none;`)} />
                      </Fragment>
                    ))}
                    <span data-tb="1" style={css(`position:absolute;inset:0;border-radius:${t.r};background:${t.bg};color:${t.color};box-shadow:${t.shadow};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;transform:scale(${t.s});transition:background-color 280ms ease, color 280ms ease, box-shadow 280ms ease, transform 260ms cubic-bezier(.3,1.4,.5,1), border-radius 240ms ease;pointer-events:none;`)}>
                      <span style={css(`font-size:${t.fs}px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;line-height:1.05;`)}>
                        {t.n}
                      </span>
                      <span style={css(`font-size:11.5px;font-weight:600;color:${t.subColor};white-space:nowrap;font-variant-numeric:tabular-nums;`)}>
                        {t.l1}
                      </span>
                      {t.has2 && (
                        <>
                          <span style={css(`font-size:11.5px;font-weight:500;color:${t.subColor};white-space:nowrap;font-variant-numeric:tabular-nums;opacity:.85;`)}>
                            {t.l2}
                          </span>
                        </>
                      )}
                    </span>
                    {t.hasHandle && (
                      <>
                        <span onPointerDown={t.rz} aria-hidden="true" style={css(`position:absolute;right:-24px;bottom:-24px;width:48px;height:48px;display:grid;place-items:center;touch-action:none;cursor:nwse-resize;`)}>
                          <span style={css(`width:22px;height:22px;border-radius:50%;background:var(--raised);box-shadow:0 0 0 2.5px var(--ink), 0 4px 10px rgba(20,12,4,0.25);`)} />
                        </span>
                      </>
                    )}
                  </button>
                </Fragment>
              ))}
            </div>
            {vm.fl.empty && (
              <>
                <div style={css(`position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;`)}>
                  <div style={css(`display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:28px;letter-spacing:-0.01em;`)}>
                      {vm.fl.emptyTitle}
                    </span>
                    <span style={css(`font-size:13.5px;color:var(--ink2);`)}>
                      {vm.fl.emptySub}
                    </span>
                  </div>
                </div>
              </>
            )}
            <div data-flpick="1" style={css(`position:absolute;left:50%;top:14px;height:60px;border-radius:22px;background:var(--dock);color:var(--dockInk);box-shadow:0 20px 40px -20px rgba(20,12,4,0.55);display:flex;align-items:center;gap:12px;padding:0 8px 0 20px;white-space:nowrap;transform:translate(-50%, ${vm.fl.pickY});opacity:${vm.fl.pickOp};pointer-events:${vm.fl.pickPE};transition:transform 420ms cubic-bezier(.2,.9,.25,1), opacity 220ms ease;`)}>
              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                <path d={vm.fl.pickIcon} />
              </svg>
              <span style={css(`display:flex;flex-direction:column;gap:1px;`)}>
                <span style={css(`font-size:14.5px;font-weight:600;`)}>
                  {vm.fl.pickTitle}
                </span>
                <span style={css(`font-size:12px;color:var(--dockInk2);`)}>
                  {vm.fl.pickSub}
                </span>
              </span>
              <button onClick={vm.flPickCancel} style={css(`height:46px;padding:0 18px;margin-left:6px;border-radius:16px;background:var(--dockKey);font-size:14px;font-weight:600;`)} className="posx-a3">
                {"Annuler"}
              </button>
            </div>
            <div data-flbar="1" role="status" style={css(`position:absolute;left:14px;right:14px;bottom:14px;height:68px;border-radius:22px;background:var(--dock);color:var(--dockInk);box-shadow:0 22px 44px -20px rgba(20,12,4,0.55);display:flex;align-items:center;gap:10px;padding:0 8px 0 20px;transform:translateY(${vm.fb.y});opacity:${vm.fb.op};pointer-events:${vm.fb.pe};transition:transform 440ms cubic-bezier(.2,.9,.25,1), opacity 240ms ease;`)}>
              {vm.fb.idle && (
                <>
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--dockInk2);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M9 4.5v15M15 4.5v15M4.5 9h15M4.5 15h15" />
                  </svg>
                  <span style={css(`display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;`)}>
                    <span style={css(`font-size:14.5px;font-weight:600;`)}>
                      {"Configuration du plan"}
                    </span>
                    <span style={css(`font-size:12px;color:var(--dockInk2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.fb.hint}
                    </span>
                  </span>
                  <button onClick={vm.flDone} style={css(`height:52px;padding:0 22px;border-radius:17px;background:var(--dockKey);font-size:14.5px;font-weight:600;flex:none;`)} className="posx-a3">
                    {"Terminer"}
                  </button>
                </>
              )}
              {vm.fb.dirty && (
                <>
                  <span style={css(`width:9px;height:9px;border-radius:50%;flex:none;background:var(--accent);`)} />
                  <span style={css(`display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;padding-left:2px;`)}>
                    <span style={css(`font-size:14.5px;font-weight:600;`)}>
                      {vm.fb.msg}
                    </span>
                    <span style={css(`font-size:12px;color:var(--dockInk2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.fb.hint}
                    </span>
                  </span>
                  <button onClick={vm.flCancelDraft} style={css(`height:52px;padding:0 20px;border-radius:17px;background:var(--dockKey);font-size:14.5px;font-weight:600;flex:none;`)} className="posx-a3">
                    {"Annuler"}
                  </button>
                  <button data-flsave="1" onClick={vm.flSave} style={css(`height:52px;padding:0 22px 0 18px;border-radius:17px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;gap:8px;font-size:14.5px;font-weight:600;flex:none;`)} className="posx-a3">
                    <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                    {"Enregistrer le plan"}
                  </button>
                </>
              )}
              {vm.fb.leave && (
                <>
                  <svg width="20" height="20" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M12 3.5l9 16H3z" />
                    <path d="M12 10v4M12 17h.01" />
                  </svg>
                  <span style={css(`display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;padding-left:2px;`)}>
                    <span style={css(`font-size:14.5px;font-weight:600;`)}>
                      {"Quitter sans enregistrer ?"}
                    </span>
                    <span style={css(`font-size:12px;color:var(--dockInk2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.fb.msg}
                    </span>
                  </span>
                  <button onClick={vm.flStay} style={css(`height:52px;padding:0 16px;border-radius:17px;background:var(--dockKey);font-size:14px;font-weight:600;flex:none;`)} className="posx-a3">
                    {"Rester"}
                  </button>
                  <button onClick={vm.flDiscardLeave} style={css(`height:52px;padding:0 16px;border-radius:17px;background:var(--dockKey);color:oklch(0.8 0.1 27);font-size:14px;font-weight:600;flex:none;`)} className="posx-a3">
                    {"Ignorer"}
                  </button>
                  <button data-flsave="1" onClick={vm.flSaveLeave} style={css(`height:52px;padding:0 18px;border-radius:17px;background:var(--accent);color:var(--onAccent);font-size:14px;font-weight:600;flex:none;`)} className="posx-a3">
                    {"Enregistrer"}
                  </button>
                </>
              )}
              {vm.fb.saved && (
                <>
                  <span data-flok="1" style={css(`width:36px;height:36px;border-radius:50%;flex:none;background:var(--okSoft);color:var(--ok);display:grid;place-items:center;`)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                  <span style={css(`font-size:14.5px;font-weight:600;flex:1;min-width:0;padding-left:2px;`)}>
                    {"Plan enregistré"}
                  </span>
                  <span style={css(`font-size:12px;color:var(--dockInk2);padding-right:12px;white-space:nowrap;`)}>
                    {"Visible en salle et à la caisse"}
                  </span>
                </>
              )}
            </div>
          </div>
          <aside ref={vm.flDrRef} aria-label={vm.dr.aria} style={css(`position:absolute;top:0;right:0;bottom:0;width:400px;border-radius:26px;background:var(--surface);box-shadow:var(--shTile);display:flex;flex-direction:column;overflow:hidden;transform:translateX(${vm.fl.drX});opacity:${vm.fl.drOp};visibility:${vm.fl.drVis};pointer-events:${vm.fl.drPE};transition:${vm.fl.drTrans};`)}>
            <div data-drs="h" style={css(`flex:none;display:flex;align-items:flex-start;gap:12px;padding:20px 14px 12px 22px;`)}>
              <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:7px;`)}>
                <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                  {vm.dr.kicker}
                </span>
                <span style={css(`font-family:'Newsreader',serif;font-size:34px;line-height:1;letter-spacing:-0.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                  {vm.dr.title}
                </span>
                {vm.dr.hasPill && (
                  <>
                    <span style={css(`align-self:flex-start;display:flex;align-items:center;gap:7px;height:30px;padding:0 12px 0 10px;border-radius:10px;background:${vm.dr.pillBg};color:${vm.dr.pillColor};font-size:12.5px;font-weight:600;white-space:nowrap;transition:background-color 260ms ease, color 260ms ease;`)}>
                      <span style={css(`width:8px;height:8px;border-radius:50%;background:currentColor;`)} />
                      {vm.dr.pill}
                    </span>
                  </>
                )}
              </div>
              <button onClick={vm.dr.close} aria-label={vm.dr.closeAria} style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a13">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                  <path d={vm.dr.closeIcon} />
                </svg>
              </button>
            </div>
            {vm.dr.svc && (
              <>
                <div style={css(`flex:1;min-height:0;overflow-y:auto;padding:6px 22px 18px;display:flex;flex-direction:column;gap:20px;`)}>
                  {vm.dr.isRes && (
                    <>
                      <div data-drs="r" style={css(`display:flex;flex-direction:column;gap:4px;padding:16px 18px;border-radius:20px;background:var(--okSoft);color:var(--ok);`)}>
                        <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;`)}>
                          {"Réservation"}
                        </span>
                        <span style={css(`font-family:'Newsreader',serif;font-size:24px;line-height:1.15;color:var(--ink);`)}>
                          {vm.dr.resName}
                        </span>
                        <span style={css(`font-size:13.5px;font-weight:500;`)}>
                          {vm.dr.resInfo}
                        </span>
                      </div>
                    </>
                  )}
                  {vm.dr.showCov && (
                    <>
                      <div data-drs="c" style={css(`display:flex;align-items:center;gap:12px;`)}>
                        <span style={css(`display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;`)}>
                          <span style={css(`font-size:15px;font-weight:600;`)}>
                            {"Couverts"}
                          </span>
                          <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                            {vm.dr.covHint}
                          </span>
                        </span>
                        <div style={css(`display:flex;align-items:center;height:56px;border-radius:18px;background:var(--sunken);flex:none;`)}>
                          <button onClick={vm.flCovDec} aria-label="Moins de couverts" style={css(`width:56px;height:56px;display:grid;place-items:center;opacity:${vm.dr.decOp};`)} className="posx-a2">
                            <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                              <path d="M5 12h14" />
                            </svg>
                          </button>
                          <span data-flcov="1" style={css(`width:34px;text-align:center;font-size:20px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                            {vm.dr.cov}
                          </span>
                          <button onClick={vm.flCovInc} aria-label="Plus de couverts" style={css(`width:56px;height:56px;display:grid;place-items:center;opacity:${vm.dr.incOp};`)} className="posx-a2">
                            <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                  {vm.dr.isOcc && (
                    <>
                      <div data-drs="f" style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:14px 16px;`)}>
                        {vm.dr.facts.map((f, i14) => (
                          <Fragment key={i14}>
                            <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                              <span style={css(`font-size:12px;color:var(--ink2);`)}>
                                {f.k}
                              </span>
                              <span style={css(`font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                {f.v}
                              </span>
                            </span>
                          </Fragment>
                        ))}
                      </div>
                      <div data-drs="i" style={css(`display:flex;flex-direction:column;`)}>
                        {vm.dr.items.map((l, i15) => (
                          <Fragment key={i15}>
                            <div style={css(`display:flex;align-items:baseline;gap:10px;min-height:38px;padding:8px 0;box-shadow:0 1px 0 var(--line);font-size:14px;`)}>
                              <span style={css(`width:26px;flex:none;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                                {l.qty}
                                {"×"}
                              </span>
                              <span style={css(`flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                {l.name}
                              </span>
                              <span style={css(`font-size:11.5px;font-weight:600;color:${l.stColor};white-space:nowrap;`)}>
                                {l.st}
                              </span>
                              <span style={css(`width:62px;text-align:right;font-variant-numeric:tabular-nums;`)}>
                                {l.total}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                        {vm.dr.hasMore && (
                          <>
                            <span style={css(`padding-top:8px;font-size:12.5px;color:var(--ink2);`)}>
                              {vm.dr.more}
                            </span>
                          </>
                        )}
                        <div style={css(`display:flex;justify-content:space-between;align-items:baseline;padding-top:12px;`)}>
                          <span style={css(`font-size:15px;font-weight:600;`)}>
                            {"Total"}
                          </span>
                          <span style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                            <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1;letter-spacing:-0.015em;font-variant-numeric:tabular-nums lining-nums;`)}>
                              {vm.dr.total}
                            </span>
                            <span style={css(`font-size:14px;color:var(--ink2);`)}>
                              {"DT"}
                            </span>
                          </span>
                        </div>
                      </div>
                      <button data-drs="b" role="switch" aria-checked={vm.dr.bill} onClick={vm.flBillTog} style={css(`display:flex;align-items:center;gap:14px;min-height:62px;padding:0 4px;border-radius:17px;text-align:left;`)} className="posx-a7">
                        <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                          <span style={css(`font-size:15px;font-weight:600;`)}>
                            {"Addition demandée"}
                          </span>
                          <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                            {vm.dr.billSub}
                          </span>
                        </span>
                        <span style={css(`position:relative;width:52px;height:30px;border-radius:15px;flex:none;background:${vm.dr.billTrack};transition:background-color 220ms ease;`)}>
                          <span style={css(`position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:#FFFDFA;box-shadow:0 1px 3px rgba(20,10,0,0.28);transform:translateX(${vm.dr.billKnob});transition:transform 280ms cubic-bezier(.3,1.35,.5,1);`)} />
                        </span>
                      </button>
                      <div data-drs="a" style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px;`)}>
                        <button data-fltransfer="1" onClick={vm.flStartTransfer} style={css(`height:56px;border-radius:17px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:9px;font-size:14.5px;font-weight:600;`)} className="posx-a0">
                          <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M4 8h13M13.5 4.5L17 8l-3.5 3.5" />
                            <path d="M20 16H7M10.5 12.5L7 16l3.5 3.5" />
                          </svg>
                          {"Transférer"}
                        </button>
                        <button data-flmerge="1" onClick={vm.flStartMerge} style={css(`height:56px;border-radius:17px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:9px;font-size:14.5px;font-weight:600;`)} className="posx-a0">
                          <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M6 4.5v4a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4v3" />
                            <path d="M18 4.5v4a4 4 0 0 1-4 4" />
                            <path d="M15 17l3 3 3-3" />
                          </svg>
                          {"Fusionner"}
                        </button>
                      </div>
                    </>
                  )}
                  {vm.dr.hasNote && (
                    <>
                      <div data-drs="n" style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:${vm.dr.noteBg};color:${vm.dr.noteColor};font-size:13px;line-height:1.45;`)}>
                        <svg width="17" height="17" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17z" />
                          <path d="M12 11v5M12 8h.01" />
                        </svg>
                        <span style={css(`text-wrap:pretty;`)}>
                          {vm.dr.note}
                        </span>
                      </div>
                    </>
                  )}
                </div>
                <div style={css(`flex:none;display:flex;gap:10px;padding:12px 14px 14px;box-shadow:0 -1px 0 var(--line);`)}>
                  {vm.dr.hasSec && (
                    <>
                      <button onClick={vm.dr.secTap} style={css(`height:60px;padding:0 20px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;white-space:nowrap;`)} className="posx-a0">
                        {vm.dr.sec}
                      </button>
                    </>
                  )}
                  <button data-flpri="1" onClick={vm.dr.priTap} style={css(`flex:1;height:60px;border-radius:19px;background:${vm.dr.priBg};color:${vm.dr.priColor};box-shadow:${vm.dr.priSh};display:flex;align-items:center;justify-content:center;gap:9px;font-size:16px;font-weight:600;white-space:nowrap;transition:transform 140ms ease, background-color 220ms ease;`)} className="posx-a14">
                    <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d={vm.dr.priIcon} />
                    </svg>
                    {vm.dr.pri}
                    {" "}
                  </button>
                </div>
              </>
            )}
            {vm.dr.ins && (
              <>
                <div ref={vm.flInsRef} style={css(`flex:1;min-height:0;overflow-y:auto;padding:6px 22px 22px;display:flex;flex-direction:column;gap:22px;`)}>
                  {vm.ins.isSpace && (
                    <>
                      <label data-drs="1" style={css(`position:relative;display:flex;flex-direction:column;gap:6px;`)}>
                        <input data-flspname="1" value={vm.ins.spName} onChange={vm.ins.onSpName} placeholder="Ex. Terrasse, Étage" aria-label="Nom de l’espace" style={css(`width:100%;height:62px;border-radius:17px;background:var(--sunken);box-shadow:${vm.ins.spRing};padding:22px 16px 0;font-size:15.5px;font-weight:600;transition:box-shadow 180ms ease;`)} className="posx-f15" />
                        <span style={css(`position:absolute;left:16px;top:11px;font-size:12px;color:var(--ink2);pointer-events:none;`)}>
                          {"Nom de l’espace"}
                        </span>
                        {vm.ins.spErr && (
                          <>
                            <span style={css(`font-size:12.5px;color:var(--dangerInk);padding:0 6px;`)}>
                              {"Donnez un nom à cet espace"}
                            </span>
                          </>
                        )}
                      </label>
                      <div data-drs="2" style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                        <span style={css(`font-size:15px;font-weight:600;`)}>
                          {"Ajouter une table"}
                        </span>
                        <div style={css(`display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:8px;`)}>
                          {vm.ins.shapes.map((p, i16) => (
                            <Fragment key={i16}>
                              <button data-fladd={p.name} onClick={p.add} style={css(`height:104px;border-radius:18px;background:var(--sunken);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;transition:transform 120ms ease;`)} className="posx-a1">
                                <span style={css(`width:${p.w}px;height:${p.h}px;border-radius:${p.r};background:var(--raised);box-shadow:var(--shTile);`)} />
                                <span style={css(`display:flex;flex-direction:column;align-items:center;gap:1px;text-align:center;`)}>
                                  <span style={css(`font-size:13.5px;font-weight:600;white-space:nowrap;`)}>
                                    {p.name}
                                  </span>
                                  <span style={css(`font-size:11.5px;color:var(--ink2);white-space:nowrap;`)}>
                                    {p.cap}
                                  </span>
                                </span>
                              </button>
                            </Fragment>
                          ))}
                        </div>
                      </div>
                      <div data-drs="3" style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                        <span style={css(`font-size:15px;font-weight:600;`)}>
                          {"Ordre des espaces"}
                        </span>
                        <div style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px;`)}>
                          <button onClick={vm.ins.spLeft} style={css(`height:52px;border-radius:16px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;opacity:${vm.ins.leftOp};`)} className="posx-a0">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M15 6l-6 6 6 6" />
                            </svg>
                            {"Avant"}
                          </button>
                          <button onClick={vm.ins.spRight} style={css(`height:52px;border-radius:16px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;opacity:${vm.ins.rightOp};`)} className="posx-a0">
                            {"Après"}
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>
                        </div>
                        <span style={css(`font-size:12.5px;line-height:1.45;color:var(--ink2);text-wrap:pretty;`)}>
                          {vm.ins.spInfo}
                        </span>
                      </div>
                      <button data-drs="4" onClick={vm.ins.spDel} style={css(`align-self:flex-start;height:48px;padding:0 16px 0 13px;border-radius:15px;color:var(--dangerInk);display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;opacity:${vm.ins.spDelOp};`)} className="posx-a16">
                        <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M5 7h14M10 7V4.5h4V7" />
                          <path d="M6.5 7l1 13h9l1-13" />
                        </svg>
                        {"Supprimer l’espace"}
                      </button>
                    </>
                  )}
                  {vm.ins.isTable && (
                    <>
                      {vm.ins.locked && (
                        <>
                          <div data-drs="0" style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:var(--accentSoft);color:var(--accentInk);font-size:13px;line-height:1.45;`)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                            </svg>
                            <span style={css(`text-wrap:pretty;`)}>
                              {vm.ins.lockMsg}
                            </span>
                          </div>
                        </>
                      )}
                      <label data-drs="1" style={css(`position:relative;display:flex;flex-direction:column;gap:6px;`)}>
                        <input data-flnum="1" inputMode="numeric" value={vm.ins.num} onChange={vm.ins.onNum} aria-label="Numéro de table" style={css(`width:100%;height:62px;border-radius:17px;background:var(--sunken);box-shadow:${vm.ins.numRing};padding:22px 16px 0;font-size:17px;font-weight:600;font-variant-numeric:tabular-nums;transition:box-shadow 180ms ease;`)} className="posx-f15" />
                        <span style={css(`position:absolute;left:16px;top:11px;font-size:12px;color:var(--ink2);pointer-events:none;`)}>
                          {"Numéro de table"}
                        </span>
                        {vm.ins.numHasErr && (
                          <>
                            <span style={css(`font-size:12.5px;color:var(--dangerInk);padding:0 6px;`)}>
                              {vm.ins.numErr}
                            </span>
                          </>
                        )}
                      </label>
                      <div data-drs="2" style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                        <span style={css(`font-size:13px;font-weight:500;color:var(--ink2);padding-left:4px;`)}>
                          {"Forme"}
                        </span>
                        <div style={css(`position:relative;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));height:52px;border-radius:17px;background:var(--sunken);padding:4px;`)}>
                          <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:calc(4px + ${vm.ins.shI} * (100% - 8px) / 3);width:calc((100% - 8px) / 3);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);transition:left 360ms cubic-bezier(.3,.9,.25,1);`)} />
                          {vm.ins.shOpts.map((o, i17) => (
                            <Fragment key={i17}>
                              <button onClick={o.tap} aria-pressed={o.on} style={css(`position:relative;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:${o.color};transition:color 200ms ease;`)}>
                                {o.label}
                              </button>
                            </Fragment>
                          ))}
                        </div>
                      </div>
                      <div data-drs="3" style={css(`display:flex;flex-direction:column;`)}>
                        {vm.ins.steps.map((p, i18) => (
                          <Fragment key={i18}>
                            <div style={css(`display:flex;align-items:center;gap:12px;min-height:66px;box-shadow:0 1px 0 var(--line);`)}>
                              <span style={css(`display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;`)}>
                                <span style={css(`font-size:15px;font-weight:600;`)}>
                                  {p.label}
                                </span>
                                <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                  {p.hint}
                                </span>
                              </span>
                              <div style={css(`display:flex;align-items:center;height:52px;border-radius:16px;background:var(--sunken);flex:none;`)}>
                                <button onClick={p.dec} aria-label={p.decAria} style={css(`width:52px;height:52px;display:grid;place-items:center;opacity:${p.decOp};`)} className="posx-a2">
                                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                                    <path d="M5 12h14" />
                                  </svg>
                                </button>
                                <span style={css(`min-width:42px;text-align:center;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                                  {p.val}
                                </span>
                                <button onClick={p.inc} aria-label={p.incAria} style={css(`width:52px;height:52px;display:grid;place-items:center;opacity:${p.incOp};`)} className="posx-a2">
                                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                                    <path d="M12 5v14M5 12h14" />
                                  </svg>
                                </button>
                              </div>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                      <div data-drs="4" style={css(`display:flex;align-items:center;gap:16px;`)}>
                        <div role="group" aria-label="Déplacer la table" style={css(`display:grid;grid-template-columns:repeat(3, 52px);grid-template-rows:repeat(3, 44px);gap:3px;flex:none;`)}>
                          <span />
                          <button onClick={vm.ins.mvU} aria-label="Déplacer vers le haut" style={css(`border-radius:12px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M6 15l6-6 6 6" />
                            </svg>
                          </button>
                          <span />
                          <button onClick={vm.ins.mvL} aria-label="Déplacer vers la gauche" style={css(`border-radius:12px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M15 6l-6 6 6 6" />
                            </svg>
                          </button>
                          <span style={css(`display:grid;place-items:center;font-size:10.5px;font-weight:600;color:var(--ink2);letter-spacing:.04em;`)}>
                            {"20"}
                          </span>
                          <button onClick={vm.ins.mvR} aria-label="Déplacer vers la droite" style={css(`border-radius:12px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>
                          <span />
                          <button onClick={vm.ins.mvD} aria-label="Déplacer vers le bas" style={css(`border-radius:12px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M6 9l6 6 6-6" />
                            </svg>
                          </button>
                          <span />
                        </div>
                        <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;`)}>
                          <span style={css(`font-size:13px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                            {vm.ins.pos}
                          </span>
                          <button onClick={vm.ins.rot} style={css(`height:52px;border-radius:16px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;opacity:${vm.ins.rotOp};`)} className="posx-a0">
                            <svg width="17" height="17" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
                              <path d="M19.5 4.5v4h-4" />
                            </svg>
                            {"Pivoter 90°"}
                          </button>
                        </div>
                      </div>
                      {vm.ins.multiSpace && (
                        <>
                          <div data-drs="5" style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                            <span style={css(`font-size:13px;font-weight:500;color:var(--ink2);padding-left:4px;`)}>
                              {"Espace"}
                            </span>
                            <div style={css(`display:flex;flex-wrap:wrap;gap:6px;`)}>
                              {vm.ins.spOpts.map((o, i19) => (
                                <Fragment key={i19}>
                                  <button onClick={o.tap} aria-pressed={o.on} style={css(`height:46px;padding:0 15px;border-radius:15px;background:${o.bg};color:${o.color};box-shadow:${o.ring};font-size:14px;font-weight:600;transition:background-color 160ms ease, box-shadow 160ms ease;`)} className="posx-a3">
                                    {o.label}
                                  </button>
                                </Fragment>
                              ))}
                            </div>
                          </div>
                        </>
                      )}
                      <div data-drs="6" style={css(`display:flex;gap:8px;`)}>
                        <button onClick={vm.ins.dup} style={css(`height:48px;padding:0 16px 0 13px;border-radius:15px;background:var(--sunken);display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;`)} className="posx-a3">
                          <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M8.5 8.5h11v11h-11z" />
                            <path d="M15.5 8.5V4.5h-11v11h4" />
                          </svg>
                          {"Dupliquer"}
                        </button>
                        <button onClick={vm.ins.del} style={css(`height:48px;padding:0 16px 0 13px;border-radius:15px;color:var(--dangerInk);display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;opacity:${vm.ins.delOp};`)} className="posx-a16">
                          <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M5 7h14M10 7V4.5h4V7" />
                            <path d="M6.5 7l1 13h9l1-13" />
                          </svg>
                          {"Supprimer"}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:30;pointer-events:${vm.cf.pe};visibility:${vm.cf.vis};`)}>
          <div onClick={vm.flConfirmNo} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.cf.scrim};transition:opacity 260ms ease;`)} />
          <div ref={vm.flCfRef} role="alertdialog" aria-label={vm.cf.title} style={css(`position:absolute;left:50%;top:50%;width:580px;margin-left:-290px;transform:translateY(-50%);border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:26px 26px 20px;display:flex;flex-direction:column;gap:18px;`)}>
            <div style={css(`display:flex;flex-direction:column;gap:6px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:${vm.cf.kColor};`)}>
                {vm.cf.kicker}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;text-wrap:pretty;`)}>
                {vm.cf.title}
              </span>
            </div>
            {vm.cf.hasCards && (
              <>
                <div style={css(`display:flex;align-items:center;gap:10px;`)}>
                  <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;padding:14px 16px;border-radius:18px;background:var(--sunken);`)}>
                    <span style={css(`font-size:12px;color:var(--ink2);`)}>
                      {vm.cf.aK}
                    </span>
                    <span style={css(`font-size:17px;font-weight:600;`)}>
                      {vm.cf.aT}
                    </span>
                    <span style={css(`font-size:12.5px;color:var(--ink2);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.cf.aS}
                    </span>
                  </div>
                  <span style={css(`width:36px;height:36px;border-radius:50%;flex:none;background:var(--accent);color:var(--onAccent);display:grid;place-items:center;`)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d={vm.cf.icon} />
                    </svg>
                  </span>
                  <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;padding:14px 16px;border-radius:18px;background:var(--sunken);`)}>
                    <span style={css(`font-size:12px;color:var(--ink2);`)}>
                      {vm.cf.bK}
                    </span>
                    <span style={css(`font-size:17px;font-weight:600;`)}>
                      {vm.cf.bT}
                    </span>
                    <span style={css(`font-size:12.5px;color:var(--ink2);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.cf.bS}
                    </span>
                  </div>
                </div>
              </>
            )}
            <span style={css(`font-size:14px;line-height:1.5;color:var(--ink2);text-wrap:pretty;`)}>
              {vm.cf.body}
            </span>
            {vm.cf.hasWarn && (
              <>
                <span style={css(`font-size:13px;line-height:1.45;color:var(--accentInk);font-weight:500;`)}>
                  {vm.cf.warn}
                </span>
              </>
            )}
            <div style={css(`display:flex;gap:10px;margin-top:4px;`)}>
              <button onClick={vm.flConfirmNo} style={css(`height:60px;padding:0 26px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;`)} className="posx-a0">
                {"Annuler"}
              </button>
              <button data-flok="1" onClick={vm.flConfirmYes} style={css(`flex:1;height:60px;display:flex;align-items:center;justify-content:center;border-radius:19px;background:${vm.cf.okBg};color:${vm.cf.okColor};font-size:16px;font-weight:600;white-space:nowrap;`)} className="posx-a14">
                {vm.cf.ok}
              </button>
            </div>
          </div>
        </div>
      </section>
      <section ref={vm.odRef} data-screen-label="Commandes & Historique" aria-label="Commandes et historique" style={css(`position:absolute;inset:0;z-index:3;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.odOp};transform:translateX(${vm.odX});visibility:${vm.odVis};pointer-events:${vm.odPE};transition:${vm.odTrans};`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div data-odtitle="1" style={css(`flex:none;display:flex;align-items:center;gap:16px;padding:2px 24px 12px 30px;min-width:0;`)}>
          <div style={css(`display:flex;align-items:baseline;gap:14px;flex:1;min-width:0;`)}>
            <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
              {"Commandes"}
            </h1>
            <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
              {vm.odSub}
            </span>
          </div>
          <label style={css(`position:relative;display:flex;align-items:center;width:var(--od-search, 330px);height:52px;border-radius:18px;background:var(--sunken);flex:none;box-shadow:${vm.odQRing};transition:box-shadow 200ms ease;`)}>
            <svg width="18" height="18" viewBox="0 0 24 24" style={css(`position:absolute;left:16px;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;`)}>
              <path d="M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM15.5 15.5L20 20" />
            </svg>
            <input data-odq="1" value={vm.odQ} onChange={vm.odOnQ} placeholder="N°, table, client, produit…" aria-label="Rechercher une commande" style={css(`width:100%;height:52px;padding:0 48px 0 46px;font-size:15px;font-weight:500;background:transparent;`)} className="posx-f17" />
            {vm.odHasQ && (
              <>
                <button onClick={vm.odClearQ} aria-label="Effacer la recherche" style={css(`position:absolute;right:6px;width:40px;height:40px;border-radius:13px;display:grid;place-items:center;color:var(--ink2);`)} className="posx-a18">
                  <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </>
            )}
          </label>
        </div>
        <div style={css(`position:relative;z-index:6;flex:none;display:flex;align-items:center;gap:8px;padding:0 24px 14px 24px;min-width:0;`)}>
          <div data-odtabs="1" role="tablist" style={css(`position:relative;display:grid;grid-template-columns:repeat(4, minmax(0, 1fr));width:620px;height:52px;padding:4px;border-radius:18px;background:var(--sunken);flex:none;`)}>
            <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:calc(4px + ${vm.odTabI} * (100% - 8px) / 4);width:calc((100% - 8px) / 4);border-radius:14px;background:var(--raised);box-shadow:var(--shTile);transition:left 380ms cubic-bezier(.3,.9,.25,1);`)} />
            {vm.odTabs.map((t, i20) => (
              <Fragment key={i20}>
                <button role="tab" aria-selected={t.on} onClick={t.tap} style={css(`position:relative;border-radius:14px;display:flex;align-items:center;justify-content:center;gap:8px;color:${t.color};white-space:nowrap;transition:color 200ms ease;`)}>
                  <span style={css(`font-size:14.5px;font-weight:600;`)}>
                    {t.name}
                  </span>
                  <span data-odcount={t.id} style={css(`min-width:24px;height:22px;padding:0 7px;border-radius:11px;background:${t.cBg};color:${t.cColor};font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;display:grid;place-items:center;transition:background-color 220ms ease, color 220ms ease;`)}>
                    {t.n}
                  </span>
                </button>
              </Fragment>
            ))}
          </div>
          <span style={css(`flex:1;`)} />
          {vm.odAnyF && (
            <>
              <button onClick={vm.odResetF} style={css(`height:52px;padding:0 12px;border-radius:16px;color:var(--accentInk);font-size:13.5px;font-weight:600;white-space:nowrap;`)} className="posx-a12">
                {"Réinitialiser"}
              </button>
            </>
          )}
          {vm.odChips.map((c, i21) => (
            <Fragment key={i21}>
              <div style={css(`position:relative;flex:none;`)}>
                <button onClick={c.tap} aria-expanded={c.open} style={css(`height:52px;padding:0 14px 0 16px;border-radius:17px;background:${c.bg};color:${c.color};box-shadow:${c.ring};display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;transition:background-color 180ms ease, box-shadow 180ms ease, transform 120ms ease;`)} className="posx-a3">
                  {" "}
                  {c.label}
                  {" "}
                  <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;transform:rotate(${c.rot});transition:transform 260ms cubic-bezier(.3,.9,.25,1);`)}>
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>
                {c.open && (
                  <>
                    <div data-odpop="1" role="listbox" style={css(`position:absolute;top:60px;right:0;min-width:230px;padding:6px;border-radius:20px;background:var(--raised);box-shadow:var(--shSheet);display:flex;flex-direction:column;gap:2px;transform-origin:top right;`)}>
                      {c.opts.map((o, i22) => (
                        <Fragment key={i22}>
                          <button role="option" aria-selected={o.on} onClick={o.tap} style={css(`height:50px;padding:0 12px 0 14px;border-radius:14px;display:flex;align-items:center;gap:10px;font-size:14.5px;font-weight:${o.fw};color:var(--ink);text-align:left;background:${o.bg};white-space:nowrap;`)} className="posx-a7">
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
        {vm.odPopOpen && (
          <>
            <div onClick={vm.odPopClose} style={css(`position:absolute;inset:0;z-index:5;`)} />
          </>
        )}
        <div style={css(`flex:1;min-height:0;display:flex;flex-direction:column;padding:0 24px 0 24px;`)}>
          <div style={css(`flex:none;display:grid;grid-template-columns:var(--od-cols, 104px minmax(0, 1fr) 170px 214px 124px 16px);gap:14px;padding:0 16px 8px 16px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
            <span>
              {"Commande"}
            </span>
            <span>
              {"Table / type"}
            </span>
            <span>
              {"Employé"}
            </span>
            <span>
              {"Statut"}
            </span>
            <span style={css(`text-align:right;`)}>
              {"Total"}
            </span>
            <span />
          </div>
          <div ref={vm.odListRef} style={css(`flex:1;min-height:0;overflow-y:auto;padding:0 0 22px 0;display:flex;flex-direction:column;gap:4px;`)}>
            {vm.odRows.map((r, i23) => (
              <Fragment key={i23}>
                <div role="button" tabIndex={0} data-odrow={r.key} onClick={r.open} aria-label={r.aria} style={css(`flex:none;display:grid;grid-template-columns:var(--od-cols, 104px minmax(0, 1fr) 170px 214px 124px 16px);gap:14px;align-items:center;min-height:74px;padding:8px 16px;border-radius:20px;background:${r.bg};cursor:pointer;user-select:none;-webkit-user-select:none;transition:background-color 240ms ease;`)} className="posx-a7">
                  <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:23px;line-height:1.05;letter-spacing:-0.01em;font-variant-numeric:tabular-nums lining-nums;`)}>
                      {r.no}
                    </span>
                    <span style={css(`font-size:12px;color:var(--ink2);white-space:nowrap;font-variant-numeric:tabular-nums;`)}>
                      {r.when}
                    </span>
                  </span>
                  <span style={css(`display:flex;align-items:center;gap:12px;min-width:0;`)}>
                    <span style={css(`width:42px;height:42px;border-radius:13px;flex:none;background:${r.tagBg};color:${r.tagColor};display:grid;place-items:center;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                      {r.isTable && (
                        <>
                          {r.tableN}
                        </>
                      )}
                      {r.noTable && (
                        <>
                          <svg width="19" height="19" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d={r.icon} />
                          </svg>
                        </>
                      )}
                    </span>
                    <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                      <span style={css(`font-size:15.5px;font-weight:600;letter-spacing:-0.005em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {r.ctx}
                      </span>
                      <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {r.ctxSub}
                      </span>
                    </span>
                  </span>
                  <span style={css(`display:flex;align-items:center;gap:10px;min-width:0;`)}>
                    <span style={css(`width:32px;height:32px;border-radius:50%;flex:none;background:var(--sunken);display:grid;place-items:center;font-size:11.5px;font-weight:600;letter-spacing:.02em;`)}>
                      {r.init}
                    </span>
                    <span style={css(`font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {r.emp}
                    </span>
                  </span>
                  <span style={css(`display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0;`)}>
                    <span data-odst={r.key} style={css(`display:flex;align-items:center;gap:7px;height:26px;padding:0 10px 0 9px;border-radius:9px;background:${r.stBg};color:${r.stColor};font-size:12px;font-weight:600;white-space:nowrap;transition:background-color 260ms ease, color 260ms ease;`)}>
                      <span style={css(`width:7px;height:7px;border-radius:50%;background:currentColor;`)} />
                      {r.st}
                    </span>
                    <span style={css(`font-size:12px;color:${r.payColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;`)}>
                      {r.pay}
                    </span>
                  </span>
                  <span style={css(`text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:2px;`)}>
                    <span style={css(`font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;text-decoration:${r.strike};color:${r.totColor};`)}>
                      {r.total}
                    </span>
                    <span style={css(`font-size:11.5px;color:var(--ink2);`)}>
                      {"DT"}
                    </span>
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`justify-self:end;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </div>
              </Fragment>
            ))}
            {vm.odEmpty && (
              <>
                <div data-odempty="1" style={css(`flex:1;min-height:260px;display:grid;place-items:center;`)}>
                  <div style={css(`display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;max-width:420px;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:30px;letter-spacing:-0.01em;`)}>
                      {vm.odEmptyT}
                    </span>
                    <span style={css(`font-size:14px;line-height:1.45;color:var(--ink2);text-wrap:pretty;`)}>
                      {vm.odEmptyS}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:20;pointer-events:${vm.odDrPE};visibility:${vm.odDrVis};`)}>
          <div onClick={vm.odClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.odDrScrim};transition:opacity 260ms ease;`)} />
          <aside ref={vm.odDrRef} role="dialog" aria-label={vm.od.title} style={css(`position:absolute;top:10px;right:10px;bottom:10px;width:480px;border-radius:26px;background:var(--surface);box-shadow:var(--shSheet);display:flex;flex-direction:column;overflow:hidden;`)}>
            <div data-ods="h" style={css(`flex:none;display:flex;align-items:flex-start;gap:12px;padding:20px 14px 14px 22px;`)}>
              <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:7px;`)}>
                <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                  {vm.od.kicker}
                </span>
                <span style={css(`font-family:'Newsreader',serif;font-size:34px;line-height:1;letter-spacing:-0.02em;font-variant-numeric:tabular-nums lining-nums;`)}>
                  {vm.od.title}
                </span>
                <span style={css(`display:flex;flex-wrap:wrap;gap:6px;`)}>
                  <span data-odpill="1" style={css(`display:flex;align-items:center;gap:7px;height:28px;padding:0 11px 0 9px;border-radius:10px;background:${vm.od.stBg};color:${vm.od.stColor};font-size:12.5px;font-weight:600;white-space:nowrap;transition:background-color 260ms ease, color 260ms ease;`)}>
                    <span style={css(`width:7px;height:7px;border-radius:50%;background:currentColor;`)} />
                    {vm.od.st}
                  </span>
                  <span style={css(`display:flex;align-items:center;height:28px;padding:0 11px;border-radius:10px;background:var(--sunken);color:${vm.od.payColor};font-size:12.5px;font-weight:600;white-space:nowrap;`)}>
                    {vm.od.pay}
                  </span>
                </span>
              </div>
              <button onClick={vm.odClose} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a13">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div ref={vm.odBodyRef} style={css(`flex:1;min-height:0;overflow-y:auto;padding:4px 22px 22px;display:flex;flex-direction:column;gap:22px;`)}>
              <div data-ods="1" style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:14px 16px;`)}>
                {vm.od.facts.map((f, i24) => (
                  <Fragment key={i24}>
                    <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                      <span style={css(`font-size:12px;color:var(--ink2);`)}>
                        {f.k}
                      </span>
                      <span style={css(`font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {f.v}
                      </span>
                    </span>
                  </Fragment>
                ))}
              </div>
              {vm.od.hasNote && (
                <>
                  <div data-ods="n" style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:${vm.od.noteBg};color:${vm.od.noteColor};font-size:13px;line-height:1.45;`)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d={vm.od.noteIcon} />
                    </svg>
                    <span style={css(`text-wrap:pretty;`)}>
                      {vm.od.note}
                    </span>
                  </div>
                </>
              )}
              <div data-ods="2" style={css(`display:flex;flex-direction:column;`)}>
                <span style={css(`font-size:15px;font-weight:600;padding-bottom:4px;`)}>
                  {"Articles"}
                </span>
                {vm.od.lines.map((l, i25) => (
                  <Fragment key={i25}>
                    <div style={css(`display:flex;align-items:flex-start;gap:10px;padding:11px 0;box-shadow:0 1px 0 var(--line);`)}>
                      <span style={css(`width:28px;flex:none;font-size:14px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                        {l.qty}
                        {"×"}
                      </span>
                      <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-size:14.5px;font-weight:500;`)}>
                          {l.name}
                        </span>
                        {l.hasMods && (
                          <>
                            <span style={css(`font-size:12.5px;color:var(--ink2);line-height:1.35;`)}>
                              {l.mods}
                            </span>
                          </>
                        )}
                        <span style={css(`font-size:12px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                          {l.unit}
                          {" DT l’unité"}
                        </span>
                      </span>
                      <span style={css(`display:flex;flex-direction:column;align-items:flex-end;gap:3px;flex:none;`)}>
                        <span style={css(`font-size:14.5px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                          {l.total}
                        </span>
                        {l.hasSt && (
                          <>
                            <span style={css(`font-size:11.5px;font-weight:600;color:${l.stColor};white-space:nowrap;`)}>
                              {l.st}
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                  </Fragment>
                ))}
                <div style={css(`display:flex;flex-direction:column;gap:6px;padding-top:14px;font-size:14px;`)}>
                  <div style={css(`display:flex;justify-content:space-between;color:var(--ink2);`)}>
                    <span>
                      {"Sous-total"}
                    </span>
                    <span style={css(`font-variant-numeric:tabular-nums;`)}>
                      {vm.od.sub}
                    </span>
                  </div>
                  {vm.od.hasDisc && (
                    <>
                      <div style={css(`display:flex;justify-content:space-between;color:var(--accentInk);`)}>
                        <span>
                          {vm.od.discLabel}
                        </span>
                        <span style={css(`font-variant-numeric:tabular-nums;`)}>
                          {"− "}
                          {vm.od.disc}
                        </span>
                      </div>
                    </>
                  )}
                  <div style={css(`display:flex;justify-content:space-between;align-items:baseline;padding-top:4px;`)}>
                    <span style={css(`font-size:15px;font-weight:600;`)}>
                      {"Total TTC"}
                    </span>
                    <span style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                      <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1;letter-spacing:-0.015em;font-variant-numeric:tabular-nums lining-nums;text-decoration:${vm.od.strike};`)}>
                        {vm.od.total}
                      </span>
                      <span style={css(`font-size:14px;color:var(--ink2);`)}>
                        {"DT"}
                      </span>
                    </span>
                  </div>
                  <div style={css(`display:flex;justify-content:space-between;font-size:12.5px;color:var(--ink2);`)}>
                    <span>
                      {"dont "}
                      {vm.od.taxLabel}
                    </span>
                    <span style={css(`font-variant-numeric:tabular-nums;`)}>
                      {vm.od.tax}
                    </span>
                  </div>
                </div>
              </div>
              {vm.od.hasPrep && (
                <>
                  <div data-ods="3" style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                    <span style={css(`font-size:15px;font-weight:600;`)}>
                      {"Préparation"}
                    </span>
                    <div style={css(`display:flex;flex-direction:column;border-radius:20px;background:var(--canvas);padding:4px 14px;`)}>
                      {vm.od.prep.map((p, i26) => (
                        <Fragment key={i26}>
                          <div style={css(`display:flex;align-items:center;gap:12px;min-height:56px;box-shadow:${p.sep};`)}>
                            <svg width="19" height="19" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d={p.d1} />
                              <path d={p.d2} />
                            </svg>
                            <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;`)}>
                              <span style={css(`font-size:14.5px;font-weight:600;`)}>
                                {p.name}
                              </span>
                              <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                {p.sub}
                              </span>
                            </span>
                            <span style={css(`height:26px;padding:0 10px;border-radius:9px;background:${p.bg};color:${p.color};display:flex;align-items:center;font-size:12px;font-weight:600;white-space:nowrap;transition:background-color 260ms ease, color 260ms ease;`)}>
                              {p.st}
                            </span>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                    <div style={css(`display:flex;gap:8px;`)}>
                      {vm.od.canSend && (
                        <>
                          <button onClick={vm.odSend} style={css(`flex:1;height:52px;border-radius:16px;background:var(--accentSoft);color:var(--accentInk);display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="posx-a0">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M4 12l16-7-6 16-3-6.5z" />
                            </svg>
                            {vm.od.sendLabel}
                          </button>
                        </>
                      )}
                      {vm.od.canStep && (
                        <>
                          <button onClick={vm.odStep} style={css(`flex:1;height:52px;border-radius:16px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="posx-a0">
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M5 12.5l4.5 4.5L19 7.5" />
                            </svg>
                            {vm.od.stepLabel}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}
              <div data-ods="4" style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                <span style={css(`font-size:15px;font-weight:600;`)}>
                  {"Historique"}
                </span>
                <div style={css(`position:relative;display:flex;flex-direction:column;padding-left:4px;`)}>
                  {vm.od.events.map((e, i27) => (
                    <Fragment key={i27}>
                      <div style={css(`position:relative;display:flex;gap:14px;padding:0 0 14px 0;`)}>
                        <span style={css(`position:relative;width:10px;flex:none;display:flex;justify-content:center;`)}>
                          <span style={css(`position:absolute;top:14px;bottom:-4px;width:1.5px;background:var(--line);opacity:${e.lineOp};`)} />
                          <span style={css(`position:relative;margin-top:5px;width:9px;height:9px;border-radius:50%;background:${e.dot};box-shadow:0 0 0 3px var(--surface);`)} />
                        </span>
                        <span style={css(`width:46px;flex:none;font-size:13px;color:var(--ink2);font-variant-numeric:tabular-nums;padding-top:1px;`)}>
                          {e.time}
                        </span>
                        <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;`)}>
                          <span style={css(`font-size:14px;font-weight:500;line-height:1.35;`)}>
                            {e.label}
                          </span>
                          {e.hasSub && (
                            <>
                              <span style={css(`font-size:12.5px;color:var(--ink2);line-height:1.35;`)}>
                                {e.sub}
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                    </Fragment>
                  ))}
                </div>
              </div>
            </div>
            <div style={css(`flex:none;display:flex;gap:8px;padding:12px 14px 14px;box-shadow:0 -1px 0 var(--line);`)}>
              {vm.od.canCancel && (
                <>
                  <button data-odcancel="1" onClick={vm.odAskCancel} aria-label="Annuler la commande" style={css(`width:60px;height:60px;border-radius:19px;background:var(--dangerSoft);color:var(--dangerInk);display:grid;place-items:center;flex:none;`)} className="posx-a1">
                    <svg width="20" height="20" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17z" />
                      <path d="M9 9l6 6M15 9l-6 6" />
                    </svg>
                  </button>
                </>
              )}
              <button data-odpreview="1" onClick={vm.odPreview} style={css(`height:60px;padding:0 18px;border-radius:19px;background:var(--sunken);display:flex;align-items:center;justify-content:center;gap:8px;font-size:15px;font-weight:600;white-space:nowrap;flex:${vm.od.prevFlex};`)} className="posx-a0">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;`)}>
                  <path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z" />
                  <path d="M9 8h6M9 11.5h6" />
                </svg>
                {vm.od.prevLabel}
              </button>
              {vm.od.isOpen && (
                <>
                  <button onClick={vm.odPay} style={css(`height:60px;padding:0 18px;border-radius:19px;background:var(--sunken);display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:600;white-space:nowrap;flex:none;opacity:${vm.od.payOp};`)} className="posx-a0">
                    {"Encaisser"}
                  </button>
                  <button data-odpri="1" onClick={vm.odResume} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);display:flex;align-items:center;justify-content:center;gap:8px;font-size:15.5px;font-weight:600;white-space:nowrap;opacity:${vm.od.resOp};`)} className="posx-a14">
                    {vm.od.resLabel}
                    <svg width="17" height="17" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </button>
                </>
              )}
              {vm.od.isDone && (
                <>
                  {vm.od.canRefund && (
                    <>
                      <button data-odrefund="1" onClick={vm.odRefund} aria-label="Rembourser" style={css(`width:60px;height:60px;border-radius:19px;background:var(--sunken);color:var(--ink);display:grid;place-items:center;flex:none;`)} className="posx-a1">
                        <svg width="20" height="20" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M9 14L4 9l5-5" />
                          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                        </svg>
                      </button>
                    </>
                  )}
                  <button data-odreprint="1" onClick={vm.odReprint} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);display:flex;align-items:center;justify-content:center;gap:9px;font-size:15.5px;font-weight:600;white-space:nowrap;`)} className="posx-a14">
                    {vm.odPrintIdle && (
                      <>
                        <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M7 8.5V4h10v4.5" />
                          <path d="M6.5 17H4.5A1.5 1.5 0 0 1 3 15.5V10a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 10v5.5a1.5 1.5 0 0 1-1.5 1.5h-2" />
                          <path d="M7 13.5h10V20H7z" />
                        </svg>
                      </>
                    )}
                    {vm.odPrinting && (
                      <>
                        <span style={css(`width:16px;height:16px;border-radius:50%;flex:none;border:2px solid currentColor;border-right-color:transparent;animation:dyspin .8s linear infinite;`)} />
                      </>
                    )}
                    {" "}
                    {vm.odPrintLabel}
                    {" "}
                  </button>
                </>
              )}
            </div>
          </aside>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:30;pointer-events:${vm.rp.pe};visibility:${vm.rp.vis};`)}>
          <div onClick={vm.odRcptClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.rp.scrim};transition:opacity 260ms ease;`)} />
          <div ref={vm.odRpRef} role="dialog" aria-label={vm.rp.title} style={css(`position:absolute;left:50%;top:50%;width:720px;margin-left:-360px;transform:translateY(-50%);border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:22px;display:flex;gap:22px;`)}>
            <div style={css(`width:330px;flex:none;max-height:600px;overflow-y:auto;padding:6px 6px 14px;`)}>
              <div data-paperrp="1" style={css(`display:flex;flex-direction:column;filter:drop-shadow(0 14px 22px rgba(60,35,10,0.16));`)}>
                <div style={css(`position:relative;border-radius:8px 8px 0 0;background:var(--raised);padding:22px 22px 14px;display:flex;flex-direction:column;`)}>
                  {vm.rp.dup && (
                    <>
                      <span style={css(`position:absolute;top:14px;right:12px;padding:3px 8px;border-radius:6px;box-shadow:inset 0 0 0 1.5px var(--accentInk);color:var(--accentInk);font-size:10px;font-weight:700;letter-spacing:.14em;transform:rotate(6deg);`)}>
                        {"DUPLICATA"}
                      </span>
                    </>
                  )}
                  <div style={css(`display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:22px;line-height:1.1;`)}>
                      {vm.rp.name}
                    </span>
                    <span style={css(`font-size:11.5px;line-height:1.35;color:var(--ink2);`)}>
                      {vm.rp.addr}
                    </span>
                    <span style={css(`font-size:11px;color:var(--ink2);`)}>
                      {vm.rp.fiscal}
                    </span>
                    <span style={css(`margin-top:6px;font-size:10.5px;font-weight:700;letter-spacing:.16em;color:var(--ink2);`)}>
                      {vm.rp.docType}
                    </span>
                  </div>
                  <span style={css(`margin:12px 0 10px;border-top:1.5px dashed var(--line);`)} />
                  <div style={css(`display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:var(--ink2);`)}>
                    <span>
                      {vm.rp.meta}
                    </span>
                    <span style={css(`white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {vm.rp.ctx}
                    </span>
                  </div>
                  <div style={css(`display:flex;flex-direction:column;gap:6px;margin-top:10px;`)}>
                    {vm.rp.lines.map((l, i28) => (
                      <Fragment key={i28}>
                        <div style={css(`display:flex;gap:8px;font-size:12.5px;`)}>
                          <span style={css(`width:24px;flex:none;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                            {l.qty}
                            {"×"}
                          </span>
                          <span style={css(`flex:1;min-width:0;`)}>
                            {l.name}
                          </span>
                          <span style={css(`font-variant-numeric:tabular-nums;`)}>
                            {l.total}
                          </span>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                  <span style={css(`margin:12px 0 10px;border-top:1.5px dashed var(--line);`)} />
                  <div style={css(`display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink2);`)}>
                    {vm.rp.hasDisc && (
                      <>
                        <div style={css(`display:flex;justify-content:space-between;`)}>
                          <span>
                            {vm.rp.discLabel}
                          </span>
                          <span style={css(`font-variant-numeric:tabular-nums;`)}>
                            {"− "}
                            {vm.rp.disc}
                          </span>
                        </div>
                      </>
                    )}
                    <div style={css(`display:flex;justify-content:space-between;`)}>
                      <span>
                        {"Total HT"}
                      </span>
                      <span style={css(`font-variant-numeric:tabular-nums;`)}>
                        {vm.rp.ht}
                      </span>
                    </div>
                    <div style={css(`display:flex;justify-content:space-between;`)}>
                      <span>
                        {vm.rp.taxLabel}
                      </span>
                      <span style={css(`font-variant-numeric:tabular-nums;`)}>
                        {vm.rp.tax}
                      </span>
                    </div>
                  </div>
                  <div style={css(`display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;font-size:16px;font-weight:600;`)}>
                    <span>
                      {"Total TTC"}
                    </span>
                    <span style={css(`font-variant-numeric:tabular-nums;`)}>
                      {vm.rp.total}
                      {" DT"}
                    </span>
                  </div>
                  {vm.rp.hasPay && (
                    <>
                      <span style={css(`margin-top:6px;font-size:11.5px;color:var(--ink2);text-align:right;`)}>
                        {vm.rp.payLine}
                      </span>
                    </>
                  )}
                  <span style={css(`margin-top:12px;text-align:center;font-family:'Newsreader',serif;font-style:italic;font-size:14px;line-height:1.3;`)}>
                    {vm.rp.footer}
                  </span>
                </div>
                <span style={css(`height:10px;background:var(--raised);-webkit-mask-image:radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px);-webkit-mask-size:12px 10px;mask-image:radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px);mask-size:12px 10px;`)} />
              </div>
            </div>
            <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:14px;padding-top:6px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                {vm.rp.kicker}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;`)}>
                {vm.rp.title}
              </span>
              <span style={css(`font-size:14px;line-height:1.5;color:var(--ink2);text-wrap:pretty;`)}>
                {vm.rp.body}
              </span>
              <div style={css(`display:flex;flex-direction:column;padding:0 2px;`)}>
                {vm.rp.facts.map((f, i29) => (
                  <Fragment key={i29}>
                    <div style={css(`display:flex;justify-content:space-between;gap:12px;min-height:44px;align-items:center;box-shadow:0 1px 0 var(--line);font-size:13.5px;`)}>
                      <span style={css(`color:var(--ink2);`)}>
                        {f.k}
                      </span>
                      <span style={css(`font-weight:600;text-align:right;`)}>
                        {f.v}
                      </span>
                    </div>
                  </Fragment>
                ))}
              </div>
              <span style={css(`flex:1;`)} />
              <div style={css(`display:flex;gap:10px;`)}>
                <button onClick={vm.odRcptClose} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;display:flex;align-items:center;justify-content:center;`)} className="posx-a0">
                  {"Fermer"}
                </button>
                <button data-odprint="1" onClick={vm.odRcptPrint} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;justify-content:center;gap:9px;font-size:15.5px;font-weight:600;white-space:nowrap;`)} className="posx-a14">
                  {vm.odPrinting && (
                    <>
                      <span style={css(`width:16px;height:16px;border-radius:50%;flex:none;border:2px solid currentColor;border-right-color:transparent;animation:dyspin .8s linear infinite;`)} />
                    </>
                  )}
                  {" "}
                  {vm.rp.printLabel}
                  {" "}
                </button>
              </div>
            </div>
          </div>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:30;pointer-events:${vm.cx.pe};visibility:${vm.cx.vis};`)}>
          <div onClick={vm.odCancelNo} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.cx.scrim};transition:opacity 260ms ease;`)} />
          <div ref={vm.odCxRef} role="alertdialog" aria-label={vm.cx.title} style={css(`position:absolute;left:50%;top:50%;width:600px;margin-left:-300px;transform:translateY(-50%);border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:26px 26px 20px;display:flex;flex-direction:column;gap:18px;`)}>
            <div style={css(`display:flex;flex-direction:column;gap:6px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--dangerInk);`)}>
                {"Annulation"}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;`)}>
                {vm.cx.title}
              </span>
              <span style={css(`font-size:13.5px;color:var(--ink2);`)}>
                {vm.cx.sub}
              </span>
            </div>
            <div style={css(`display:flex;flex-direction:column;gap:10px;`)}>
              <span style={css(`font-size:14px;font-weight:600;`)}>
                {"Motif "}
                <span style={css(`font-weight:500;color:var(--ink2);`)}>
                  {"· obligatoire"}
                </span>
              </span>
              <div data-cxr="1" style={css(`display:flex;flex-wrap:wrap;gap:8px;`)}>
                {vm.cx.reasons.map((r, i30) => (
                  <Fragment key={i30}>
                    <button data-reason={r.label} onClick={r.tap} aria-pressed={r.on} style={css(`height:48px;padding:0 16px 0 13px;border-radius:24px;background:${r.bg};color:${r.color};box-shadow:${r.ring};display:flex;align-items:center;gap:7px;font-size:14px;font-weight:500;white-space:nowrap;transition:background-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 120ms ease;`)} className="posx-a1">
                      <span style={css(`width:${r.ckW};height:16px;overflow:hidden;display:flex;align-items:center;transition:width 220ms cubic-bezier(.3,.9,.25,1);`)}>
                        <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      </span>
                      {r.label}
                      {" "}
                    </button>
                  </Fragment>
                ))}
              </div>
              <input data-cxnote="1" value={vm.cx.note} onChange={vm.odCxNote} placeholder={vm.cx.notePh} aria-label="Précision sur le motif" style={css(`width:100%;height:56px;border-radius:17px;background:var(--sunken);box-shadow:${vm.cx.noteRing};padding:0 16px;font-size:15px;font-weight:500;transition:box-shadow 180ms ease;`)} className="posx-f15" />
            </div>
            {vm.cx.hasWarn && (
              <>
                <div style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:var(--accentSoft);color:var(--accentInk);font-size:13px;line-height:1.45;`)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                  </svg>
                  <span style={css(`text-wrap:pretty;`)}>
                    {vm.cx.warn}
                  </span>
                </div>
              </>
            )}
            <div style={css(`display:flex;gap:10px;margin-top:2px;`)}>
              <button onClick={vm.odCancelNo} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;display:flex;align-items:center;justify-content:center;`)} className="posx-a0">
                {"Retour"}
              </button>
              <button data-cxok="1" onClick={vm.odCancelYes} style={css(`flex:1;height:60px;border-radius:19px;background:${vm.cx.okBg};color:${vm.cx.okColor};display:flex;align-items:center;justify-content:center;gap:8px;font-size:15.5px;font-weight:600;white-space:nowrap;transition:background-color 200ms ease, color 200ms ease;`)} className="posx-a14">
                {vm.cx.ok}
              </button>
            </div>
          </div>
        </div>
      </section>
      <section ref={vm.skRef} data-screen-label="Gestion des stocks" aria-label="Gestion des stocks" style={css(`position:absolute;inset:0;z-index:3;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.skOp};transform:translateX(${vm.skX});visibility:${vm.skVis};pointer-events:${vm.skPE};transition:${vm.skTrans};`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div data-sktitle="1" style={css(`flex:none;display:flex;align-items:center;gap:14px;padding:2px 24px 12px 24px;min-width:0;`)}>
          <button onClick={vm.skBack} aria-label="Retour à Produits & Catégories" style={css(`height:48px;padding:0 14px 0 10px;border-radius:16px;background:var(--sunken);display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:600;color:var(--ink2);flex:none;white-space:nowrap;`)} className="posx-a1">
            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
              <path d="M15 6l-6 6 6 6" />
            </svg>
            {"Produits"}
          </button>
          <div style={css(`display:flex;align-items:baseline;gap:14px;flex:1;min-width:0;`)}>
            <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
              {"Stocks"}
            </h1>
            <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
              {vm.skSum}
            </span>
          </div>
          <span style={css(`display:flex;align-items:center;gap:7px;height:32px;padding:0 12px;border-radius:11px;background:var(--sunken);font-size:12.5px;font-weight:600;color:var(--ink2);white-space:nowrap;flex:none;`)}>
            <svg width="14" height="14" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
              <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
              <path d="M12 7.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z" />
            </svg>
            {vm.skBranchTxt}
          </span>
          {vm.skShowQ && (
            <>
              <label style={css(`position:relative;display:flex;align-items:center;width:300px;height:52px;border-radius:18px;background:var(--sunken);flex:none;box-shadow:${vm.skQRing};transition:box-shadow 200ms ease;`)}>
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`position:absolute;left:16px;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;`)}>
                  <path d="M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM15.5 15.5L20 20" />
                </svg>
                <input data-skq-in="1" value={vm.skQv} onChange={vm.skOnQ} placeholder={vm.skQPh} aria-label="Rechercher" style={css(`width:100%;height:52px;padding:0 48px 0 46px;font-size:15px;font-weight:500;background:transparent;`)} className="posx-f17" />
                {vm.skHasQ && (
                  <>
                    <button onClick={vm.skClearQ} aria-label="Effacer la recherche" style={css(`position:absolute;right:6px;width:40px;height:40px;border-radius:13px;display:grid;place-items:center;color:var(--ink2);`)} className="posx-a18">
                      <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                  </>
                )}
              </label>
            </>
          )}
        </div>
        <div style={css(`position:relative;z-index:6;flex:none;display:flex;align-items:center;gap:8px;padding:0 24px 14px 24px;min-width:0;`)}>
          <div data-sktabs="1" role="tablist" style={css(`position:relative;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));width:470px;height:52px;padding:4px;border-radius:18px;background:var(--sunken);flex:none;`)}>
            <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:calc(4px + ${vm.skTabI} * (100% - 8px) / 3);width:calc((100% - 8px) / 3);border-radius:14px;background:var(--raised);box-shadow:var(--shTile);transition:left 380ms cubic-bezier(.3,.9,.25,1);`)} />
            {vm.skTabs.map((t, i31) => (
              <Fragment key={i31}>
                <button role="tab" aria-selected={t.on} onClick={t.tap} style={css(`position:relative;border-radius:14px;display:flex;align-items:center;justify-content:center;gap:7px;font-size:14.5px;font-weight:600;color:${t.color};white-space:nowrap;transition:color 200ms ease;`)}>
                  {t.name}
                  {t.dot && (
                    <>
                      <span aria-label="brouillon en cours" style={css(`width:7px;height:7px;border-radius:50%;background:var(--accent);`)} />
                    </>
                  )}
                </button>
              </Fragment>
            ))}
          </div>
          <span style={css(`flex:1;`)} />
          {vm.skIsO && (
            <>
              <div style={css(`display:flex;align-items:center;gap:8px;flex:0 1 auto;min-width:0;flex-wrap:wrap;justify-content:flex-end;`)}>
                {vm.skChipF.map((c, i32) => (
                  <Fragment key={i32}>
                    <button onClick={c.tap} aria-pressed={c.on} style={css(`height:52px;padding:0 8px 0 15px;border-radius:17px;background:${c.bg};color:${c.color};box-shadow:${c.ring};display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;transition:background-color 180ms ease, box-shadow 180ms ease;`)} className="posx-a3">
                      {c.label}
                      <span style={css(`min-width:28px;height:30px;padding:0 8px;border-radius:10px;background:${c.nBg};color:${c.nColor};display:grid;place-items:center;font-size:12.5px;font-variant-numeric:tabular-nums;transition:background-color 200ms ease;`)}>
                        {c.n}
                      </span>
                    </button>
                  </Fragment>
                ))}
                <div style={css(`position:relative;flex:none;`)}>
                  <button onClick={vm.skCatChip.tap} aria-expanded={vm.skCatChip.open} style={css(`height:52px;padding:0 14px 0 16px;border-radius:17px;background:${vm.skCatChip.bg};color:${vm.skCatChip.color};box-shadow:${vm.skCatChip.ring};display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="posx-a3">
                    {vm.skCatChip.label}
                    <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;transform:rotate(${vm.skCatChip.rot});transition:transform 260ms ease;`)}>
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                  {vm.skCatChip.open && (
                    <>
                      <div data-skpop="1" style={css(`position:absolute;top:60px;right:0;min-width:240px;padding:6px;border-radius:20px;background:var(--raised);box-shadow:var(--shSheet);display:flex;flex-direction:column;gap:2px;`)}>
                        {vm.skCatChip.opts.map((o, i33) => (
                          <Fragment key={i33}>
                            <button onClick={o.tap} style={css(`height:50px;padding:0 12px 0 14px;border-radius:14px;display:flex;align-items:center;gap:10px;font-size:14.5px;font-weight:${o.fw};background:${o.bg};text-align:left;white-space:nowrap;`)} className="posx-a7">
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
              </div>
            </>
          )}
          {vm.skIsI && (
            <>
              {vm.skinv.has && (
                <>
                  <div style={css(`display:flex;align-items:center;gap:8px;`)}>
                    {vm.skinv.filters.map((c, i34) => (
                      <Fragment key={i34}>
                        <button onClick={c.tap} style={css(`height:52px;padding:0 8px 0 15px;border-radius:17px;background:${c.bg};color:${c.color};box-shadow:${c.ring};display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="posx-a3">
                          {c.label}
                          <span style={css(`min-width:28px;height:30px;padding:0 8px;border-radius:10px;background:${c.nBg};display:grid;place-items:center;font-size:12.5px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                            {c.n}
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
          {vm.skIsH && (
            <>
              <div style={css(`display:flex;align-items:center;gap:8px;`)}>
                {vm.skHChips.map((c, i35) => (
                  <Fragment key={i35}>
                    <div style={css(`position:relative;flex:none;`)}>
                      <button onClick={c.tap} aria-expanded={c.open} style={css(`height:52px;padding:0 14px 0 16px;border-radius:17px;background:${c.bg};color:${c.color};box-shadow:${c.ring};display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap;`)} className="posx-a3">
                        {c.label}
                        <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;transform:rotate(${c.rot});transition:transform 260ms ease;`)}>
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                      </button>
                      {c.open && (
                        <>
                          <div data-skpop="1" style={css(`position:absolute;top:60px;right:0;min-width:230px;padding:6px;border-radius:20px;background:var(--raised);box-shadow:var(--shSheet);display:flex;flex-direction:column;gap:2px;`)}>
                            {c.opts.map((o, i36) => (
                              <Fragment key={i36}>
                                <button onClick={o.tap} style={css(`height:50px;padding:0 12px 0 14px;border-radius:14px;display:flex;align-items:center;gap:10px;font-size:14.5px;font-weight:${o.fw};background:${o.bg};text-align:left;white-space:nowrap;`)} className="posx-a7">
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
            </>
          )}
        </div>
        {vm.skPopOpen && (
          <>
            <div onClick={vm.skPopClose} style={css(`position:absolute;inset:0;z-index:5;`)} />
          </>
        )}
        <div style={css(`flex:1;min-height:0;display:flex;flex-direction:column;padding:0 24px;`)}>
          {vm.skIsO && (
            <>
              <div style={css(`flex:none;display:grid;grid-template-columns:minmax(0, 1fr) 190px 110px 170px 16px;gap:14px;padding:0 16px 8px 16px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                <span>
                  {"Produit"}
                </span>
                <span style={css(`text-align:right;`)}>
                  {"Disponible"}
                </span>
                <span style={css(`text-align:right;`)}>
                  {"Seuil"}
                </span>
                <span>
                  {"Statut"}
                </span>
                <span />
              </div>
            </>
          )}
          {vm.skIsH && (
            <>
              <div style={css(`flex:none;display:grid;grid-template-columns:132px minmax(0, 1fr) 120px minmax(0, 1.1fr) 200px;gap:14px;padding:0 16px 8px 16px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                <span>
                  {"Date"}
                </span>
                <span>
                  {"Produit"}
                </span>
                <span>
                  {"Type"}
                </span>
                <span>
                  {"Motif · opérateur"}
                </span>
                <span style={css(`text-align:right;`)}>
                  {"Avant → après"}
                </span>
              </div>
            </>
          )}
          {vm.skIsI && (
            <>
              {vm.skinv.has && (
                <>
                  <div style={css(`flex:none;display:flex;align-items:center;gap:16px;padding:0 4px 12px 4px;`)}>
                    <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;`)}>
                      <span style={css(`display:flex;align-items:baseline;gap:10px;`)}>
                        <span style={css(`font-family:'Newsreader',serif;font-size:24px;letter-spacing:-0.01em;`)}>
                          {"Inventaire "}
                          {vm.skinv.id}
                        </span>
                        <span style={css(`font-size:13px;font-weight:600;color:var(--accentInk);`)}>
                          {vm.skinv.diffN}
                        </span>
                      </span>
                      <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {vm.skinv.meta}
                      </span>
                    </span>
                    <span style={css(`display:flex;flex-direction:column;align-items:flex-end;gap:6px;width:220px;flex:none;`)}>
                      <span style={css(`font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                        {vm.skinv.prog}
                      </span>
                      <span style={css(`width:100%;height:6px;border-radius:3px;background:var(--sunken);overflow:hidden;`)}>
                        <span style={css(`display:block;height:100%;width:${vm.skinv.progW};border-radius:3px;background:var(--accent);transition:width 420ms cubic-bezier(.3,.9,.25,1);`)} />
                      </span>
                    </span>
                  </div>
                  <div style={css(`flex:none;display:grid;grid-template-columns:minmax(0, 1fr) 110px 232px 120px;gap:14px;padding:0 16px 8px 16px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                    <span>
                      {"Produit"}
                    </span>
                    <span style={css(`text-align:right;`)}>
                      {"Théorique"}
                    </span>
                    <span style={css(`text-align:center;`)}>
                      {"Compté"}
                    </span>
                    <span style={css(`text-align:right;`)}>
                      {"Écart"}
                    </span>
                  </div>
                </>
              )}
            </>
          )}
          <div ref={vm.skListRef} style={css(`flex:1;min-height:0;overflow-y:auto;padding:0 0 18px 0;display:flex;flex-direction:column;gap:4px;`)}>
            {vm.skIsO && (
              <>
                {vm.skRows.map((r, i37) => (
                  <Fragment key={i37}>
                    <div role="button" tabIndex={0} data-skrow={r.pid} onClick={r.open} aria-label={r.aria} style={css(`flex:none;display:grid;grid-template-columns:minmax(0, 1fr) 190px 110px 170px 16px;gap:14px;align-items:center;min-height:66px;padding:6px 16px;border-radius:20px;background:${r.bg};cursor:pointer;user-select:none;-webkit-user-select:none;transition:background-color 240ms ease;`)} className="posx-a7">
                      <span style={css(`display:flex;align-items:center;gap:12px;min-width:0;`)}>
                        <span style={css(`width:10px;height:10px;border-radius:50%;flex:none;background:${r.dot};`)} />
                        <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                          <span style={css(`font-size:15.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                            {r.name}
                          </span>
                          <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                            {r.sub}
                          </span>
                        </span>
                      </span>
                      <span style={css(`display:flex;align-items:baseline;justify-content:flex-end;gap:6px;`)}>
                        {r.tracked && (
                          <>
                            <span style={css(`font-family:'Newsreader',serif;font-size:27px;line-height:1;letter-spacing:-0.015em;color:${r.qColor};font-variant-numeric:tabular-nums lining-nums;`)}>
                              {r.qty}
                            </span>
                            <span style={css(`font-size:12.5px;color:var(--ink2);width:64px;`)}>
                              {r.unit}
                            </span>
                          </>
                        )}
                        {r.untracked && (
                          <>
                            <span style={css(`font-size:15px;color:var(--ink3);width:64px;`)}>
                              {"—"}
                            </span>
                          </>
                        )}
                      </span>
                      <span style={css(`text-align:right;font-size:14px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                        {r.min}
                      </span>
                      <span>
                        <span style={css(`display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 11px 0 9px;border-radius:10px;background:${r.stBg};color:${r.stColor};font-size:12.5px;font-weight:600;white-space:nowrap;transition:background-color 260ms ease, color 260ms ease;`)}>
                          <span style={css(`width:7px;height:7px;border-radius:50%;background:currentColor;`)} />
                          {r.st}
                        </span>
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" style={css(`justify-self:end;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </div>
                  </Fragment>
                ))}
                {vm.skEmpty && (
                  <>
                    <div data-skempty="1" style={css(`flex:1;min-height:260px;display:grid;place-items:center;`)}>
                      <div style={css(`display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;max-width:420px;`)}>
                        <span style={css(`font-family:'Newsreader',serif;font-size:30px;`)}>
                          {vm.skEmptyT}
                        </span>
                        <span style={css(`font-size:14px;line-height:1.45;color:var(--ink2);`)}>
                          {vm.skEmptyS}
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
            {vm.skIsH && (
              <>
                {vm.skhrows.map((h, i38) => (
                  <Fragment key={i38}>
                    <div role="button" tabIndex={0} data-skrow={h.id} onClick={h.open} style={css(`flex:none;display:grid;grid-template-columns:132px minmax(0, 1fr) 120px minmax(0, 1.1fr) 200px;gap:14px;align-items:center;min-height:62px;padding:6px 16px;border-radius:18px;cursor:pointer;box-shadow:0 1px 0 var(--line);`)} className="posx-a7">
                      <span style={css(`font-size:13px;color:var(--ink2);font-variant-numeric:tabular-nums;white-space:nowrap;`)}>
                        {h.when}
                      </span>
                      <span style={css(`font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                        {h.name}
                      </span>
                      <span>
                        <span style={css(`display:inline-flex;align-items:center;height:26px;padding:0 10px;border-radius:9px;background:${h.tBg};color:${h.tColor};font-size:12px;font-weight:600;white-space:nowrap;`)}>
                          {h.type}
                        </span>
                      </span>
                      <span style={css(`display:flex;flex-direction:column;gap:1px;min-width:0;`)}>
                        <span style={css(`font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {h.reason}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {h.by}
                        </span>
                      </span>
                      <span style={css(`display:flex;align-items:baseline;justify-content:flex-end;gap:8px;font-variant-numeric:tabular-nums;`)}>
                        <span style={css(`font-size:14px;color:var(--ink2);`)}>
                          {h.prev}
                        </span>
                        <span style={css(`font-size:14.5px;font-weight:700;color:${h.dColor};`)}>
                          {h.delta}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink3);`)}>
                          {"→"}
                        </span>
                        <span style={css(`font-family:'Newsreader',serif;font-size:21px;line-height:1;`)}>
                          {h.next}
                        </span>
                        <span style={css(`font-size:11.5px;color:var(--ink2);`)}>
                          {h.unit}
                        </span>
                      </span>
                    </div>
                  </Fragment>
                ))}
                {vm.skHEmpty && (
                  <>
                    <div data-skempty="1" style={css(`flex:1;min-height:260px;display:grid;place-items:center;`)}>
                      <div style={css(`display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;max-width:420px;`)}>
                        <span style={css(`font-family:'Newsreader',serif;font-size:30px;`)}>
                          {"Aucun mouvement"}
                        </span>
                        <span style={css(`font-size:14px;line-height:1.45;color:var(--ink2);`)}>
                          {"Aucun mouvement ne correspond à ces filtres."}
                        </span>
                      </div>
                    </div>
                  </>
                )}
                <span style={css(`padding:10px 16px 0;font-size:12.5px;color:var(--ink2);`)}>
                  {vm.skHMore}
                </span>
              </>
            )}
            {vm.skIsI && (
              <>
                {vm.skinv.none && (
                  <>
                    <div data-skrow="start" style={css(`display:grid;grid-template-columns:minmax(0, 1fr) minmax(0, 1fr);gap:32px;align-items:start;padding:8px 4px 0;`)}>
                      <div style={css(`display:flex;flex-direction:column;gap:14px;`)}>
                        <span style={css(`font-family:'Newsreader',serif;font-size:34px;line-height:1.1;letter-spacing:-0.02em;`)}>
                          {"Inventaire physique"}
                        </span>
                        <span style={css(`font-size:14.5px;line-height:1.5;color:var(--ink2);text-wrap:pretty;max-width:460px;`)}>
                          {"Comptez les quantités réelles en rayon. Les écarts ne sont appliqués qu’après votre vérification ; un brouillon peut être repris à tout moment."}
                        </span>
                        <span style={css(`font-size:13px;font-weight:600;padding-top:4px;`)}>
                          {"Périmètre"}
                        </span>
                        <div style={css(`display:flex;flex-wrap:wrap;gap:8px;`)}>
                          {vm.skinv.scopes.map((c, i39) => (
                            <Fragment key={i39}>
                              <button onClick={c.tap} style={css(`height:48px;padding:0 16px;border-radius:16px;background:${c.bg};color:${c.color};box-shadow:${c.ring};font-size:14px;font-weight:600;white-space:nowrap;display:flex;align-items:center;transition:background-color 180ms ease, box-shadow 180ms ease;`)} className="posx-a3">
                                {c.label}
                              </button>
                            </Fragment>
                          ))}
                        </div>
                        <button onClick={vm.skInvStart} style={css(`align-self:flex-start;margin-top:6px;height:60px;padding:0 26px 0 22px;border-radius:19px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);display:flex;align-items:center;gap:10px;font-size:15.5px;font-weight:600;`)} className="posx-a0">
                          <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M8 4.5h8M6 6.5h12v14H6z" />
                            <path d="M9 11l2 2 4-4M9 16.5h6" />
                          </svg>
                          {"Démarrer l’inventaire"}
                        </button>
                      </div>
                      <div style={css(`display:flex;flex-direction:column;`)}>
                        <span style={css(`font-size:15px;font-weight:600;padding-bottom:6px;`)}>
                          {"Inventaires précédents"}
                        </span>
                        {vm.skinv.hist.map((h, i40) => (
                          <Fragment key={i40}>
                            <div role="button" tabIndex={0} onClick={h.open} style={css(`display:flex;align-items:center;gap:14px;min-height:66px;padding:0 10px;border-radius:16px;cursor:pointer;box-shadow:0 1px 0 var(--line);`)} className="posx-a7">
                              <span style={css(`display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;`)}>
                                <span style={css(`font-family:'Newsreader',serif;font-size:19px;font-variant-numeric:tabular-nums lining-nums;`)}>
                                  {h.id}
                                </span>
                                <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                  {h.when}
                                  {" · "}
                                  {h.who}
                                </span>
                              </span>
                              <span style={css(`height:26px;padding:0 10px;border-radius:9px;background:${h.nBg};color:${h.nColor};font-size:12px;font-weight:600;display:flex;align-items:center;white-space:nowrap;`)}>
                                {h.n}
                              </span>
                              <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                                <path d="M9 6l6 6-6 6" />
                              </svg>
                            </div>
                          </Fragment>
                        ))}
                        {vm.skinv.noHist && (
                          <>
                            <span style={css(`padding:12px 0;font-size:13.5px;color:var(--ink2);`)}>
                              {"Aucun inventaire validé pour cette branche."}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </>
                )}
                {vm.skinv.has && (
                  <>
                    {vm.skinv.rows.map((r, i41) => (
                      <Fragment key={i41}>
                        <div data-skrow={r.pid} style={css(`flex:none;display:grid;grid-template-columns:minmax(0, 1fr) 110px 232px 120px;gap:14px;align-items:center;min-height:68px;padding:4px 16px;border-radius:18px;box-shadow:0 1px 0 var(--line);`)}>
                          <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                            <span style={css(`font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                              {r.name}
                            </span>
                            <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                              {r.sub}
                            </span>
                          </span>
                          <span style={css(`text-align:right;font-size:16px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                            {r.exp}
                          </span>
                          <span style={css(`display:flex;align-items:center;justify-content:center;gap:6px;`)}>
                            <button onClick={r.dec} aria-label="Moins" style={css(`width:52px;height:52px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a2">
                              <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                                <path d="M6 12h12" />
                              </svg>
                            </button>
                            <input inputMode="numeric" value={r.val} onChange={r.onIn} placeholder={r.ph} aria-label={r.aria} style={css(`width:100px;height:52px;border-radius:16px;background:var(--raised);box-shadow:${r.inRing};text-align:center;font-family:'Newsreader',serif;font-size:24px;font-variant-numeric:tabular-nums lining-nums;transition:box-shadow 180ms ease;`)} className="posx-f19" />
                            <button onClick={r.inc} aria-label="Plus" style={css(`width:52px;height:52px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a2">
                              <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                                <path d="M12 6v12M6 12h12" />
                              </svg>
                            </button>
                          </span>
                          <span style={css(`text-align:right;font-size:14.5px;font-weight:700;color:${r.dColor};font-variant-numeric:tabular-nums;white-space:nowrap;transition:color 200ms ease;`)}>
                            {r.diff}
                          </span>
                        </div>
                      </Fragment>
                    ))}
                    {vm.skinv.empty && (
                      <>
                        <div data-skempty="1" style={css(`min-height:200px;display:grid;place-items:center;font-size:14px;color:var(--ink2);`)}>
                          {"Aucun produit dans ce filtre."}
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
          {vm.skIsI && (
            <>
              {vm.skinv.has && (
                <>
                  <div style={css(`flex:none;display:flex;align-items:center;gap:10px;padding:12px 0 20px;box-shadow:0 -1px 0 var(--line);`)}>
                    <button onClick={vm.skInvAskDiscard} style={css(`height:60px;padding:0 20px;border-radius:19px;color:var(--dangerInk);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="posx-a16">
                      {"Abandonner"}
                    </button>
                    <span style={css(`flex:1;`)} />
                    <button data-sksave="1" onClick={vm.skInvSave} style={css(`height:60px;padding:0 22px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;`)} className="posx-a0">
                      <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M5 4.5h11l3 3v12H5z" />
                        <path d="M8 4.5v5h7v-5M8 19.5v-5h8v5" />
                      </svg>
                      {"Enregistrer le brouillon"}
                    </button>
                    <button onClick={vm.skInvReview} style={css(`height:60px;padding:0 26px;border-radius:19px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);font-size:15.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;`)} className="posx-a0">
                      {"Vérifier les écarts"}
                      <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
        <div style={css(`position:absolute;inset:0;z-index:20;pointer-events:${vm.skDrPE};visibility:${vm.skDrVis};`)}>
          <div onClick={vm.skClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.skDrScrimOp};transition:opacity 260ms ease;`)} />
          <aside ref={vm.skDrRef} role="dialog" aria-label={vm.sksdr.name} style={css(`position:absolute;top:10px;right:10px;bottom:10px;width:470px;border-radius:26px;background:var(--surface);box-shadow:var(--shSheet);display:flex;flex-direction:column;overflow:hidden;`)}>
            <div data-skd="h" style={css(`flex:none;display:flex;align-items:flex-start;gap:12px;padding:20px 14px 10px 22px;`)}>
              <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;`)}>
                <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                  {vm.sksdr.kicker}
                </span>
                <span style={css(`font-family:'Newsreader',serif;font-size:32px;line-height:1.05;letter-spacing:-0.02em;`)}>
                  {vm.sksdr.name}
                </span>
              </div>
              <button onClick={vm.skClose} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a13">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div style={css(`flex:1;min-height:0;overflow-y:auto;padding:4px 22px 22px;display:flex;flex-direction:column;gap:20px;`)}>
              <div data-skd="1" style={css(`display:flex;align-items:flex-end;justify-content:space-between;gap:12px;`)}>
                <span style={css(`display:flex;flex-direction:column;gap:6px;`)}>
                  <span style={css(`display:flex;align-items:baseline;gap:8px;`)}>
                    <span data-skqbig="1" style={css(`display:inline-block;font-family:'Newsreader',serif;font-size:64px;line-height:.9;letter-spacing:-0.035em;font-variant-numeric:tabular-nums lining-nums;`)}>
                      {vm.sksdr.qty}
                    </span>
                    <span style={css(`font-size:16px;font-weight:600;color:var(--ink2);`)}>
                      {vm.sksdr.unit}
                    </span>
                  </span>
                  <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                    {vm.sksdr.minTxt}
                  </span>
                </span>
                <span style={css(`display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px 0 10px;border-radius:10px;background:${vm.sksdr.stBg};color:${vm.sksdr.stColor};font-size:13px;font-weight:600;white-space:nowrap;transition:background-color 260ms ease, color 260ms ease;`)}>
                  <span style={css(`width:7px;height:7px;border-radius:50%;background:currentColor;`)} />
                  {vm.sksdr.st}
                </span>
              </div>
              <div data-skd="2" style={css(`display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:8px;opacity:${vm.sksdr.actOp};transition:opacity 220ms ease;`)}>
                <button onClick={vm.skActIn} style={css(`height:64px;border-radius:19px;background:var(--okSoft);color:var(--ok);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:13.5px;font-weight:600;`)} className="posx-a3">
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  {"Entrée"}
                </button>
                <button onClick={vm.skActOut} style={css(`height:64px;border-radius:19px;background:var(--dangerSoft);color:var(--dangerInk);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:13.5px;font-weight:600;`)} className="posx-a3">
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                    <path d="M5 12h14" />
                  </svg>
                  {"Sortie"}
                </button>
                <button onClick={vm.skActAdj} style={css(`height:64px;border-radius:19px;background:var(--sunken);color:var(--ink);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:13.5px;font-weight:600;`)} className="posx-a3">
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
                    <path d="M16 5v4M10 15v4" />
                  </svg>
                  {"Ajuster"}
                </button>
              </div>
              <div data-skd="3" style={css(`display:flex;flex-direction:column;border-radius:20px;background:var(--canvas);padding:4px 16px;`)}>
                <div role="switch" tabIndex={0} aria-checked={vm.sksdr.tracked} onClick={vm.skToggleTrack} style={css(`display:flex;align-items:center;gap:14px;min-height:64px;cursor:pointer;`)}>
                  <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                    <span style={css(`font-size:14.5px;font-weight:600;`)}>
                      {"Suivi du stock"}
                    </span>
                    <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                      {"Déduit des ventes, rupture visible en caisse"}
                    </span>
                  </span>
                  <span style={css(`position:relative;width:52px;height:30px;border-radius:15px;background:${vm.sksdr.track};flex:none;transition:background-color 220ms ease;`)}>
                    <span style={css(`position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#FFF9F3;box-shadow:0 1px 3px rgba(0,0,0,.2);transform:translateX(${vm.sksdr.knob});transition:transform 260ms cubic-bezier(.3,1.3,.5,1);`)} />
                  </span>
                </div>
                {vm.sksdr.tracked && (
                  <>
                    <div style={css(`display:flex;align-items:center;gap:12px;min-height:64px;box-shadow:0 -1px 0 var(--line);`)}>
                      <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-size:14.5px;font-weight:600;`)}>
                          {"Seuil d’alerte"}
                        </span>
                        <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                          {"Stock faible à partir de"}
                        </span>
                      </span>
                      <button onClick={vm.skMinDec} aria-label="Diminuer le seuil" style={css(`width:48px;height:48px;border-radius:15px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a2">
                        <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                          <path d="M6 12h12" />
                        </svg>
                      </button>
                      <span style={css(`width:44px;text-align:center;font-family:'Newsreader',serif;font-size:24px;font-variant-numeric:tabular-nums lining-nums;`)}>
                        {vm.sksdr.min}
                      </span>
                      <button onClick={vm.skMinInc} aria-label="Augmenter le seuil" style={css(`width:48px;height:48px;border-radius:15px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a2">
                        <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                          <path d="M12 6v12M6 12h12" />
                        </svg>
                      </button>
                    </div>
                    <div style={css(`display:flex;flex-direction:column;gap:10px;padding:14px 0;box-shadow:0 -1px 0 var(--line);`)}>
                      <span style={css(`font-size:14.5px;font-weight:600;`)}>
                        {"Unité"}
                      </span>
                      <div style={css(`display:flex;flex-wrap:wrap;gap:6px;`)}>
                        {vm.sksdr.units.map((u, i42) => (
                          <Fragment key={i42}>
                            <button onClick={u.tap} aria-pressed={u.on} style={css(`height:44px;padding:0 14px;border-radius:14px;background:${u.bg};color:${u.color};box-shadow:${u.ring};font-size:13.5px;font-weight:600;display:flex;align-items:center;transition:background-color 160ms ease, box-shadow 160ms ease;`)} className="posx-a1">
                              {u.label}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
              <div data-skd="4" style={css(`display:flex;flex-direction:column;`)}>
                <span style={css(`font-size:15px;font-weight:600;padding-bottom:4px;`)}>
                  {"Mouvements récents"}
                </span>
                {vm.sksdr.movs.map((m, i43) => (
                  <Fragment key={i43}>
                    <div style={css(`display:flex;align-items:center;gap:12px;min-height:58px;box-shadow:${m.sep};`)}>
                      <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {m.label}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {m.time}
                          {" · "}
                          {m.by}
                        </span>
                      </span>
                      <span style={css(`font-size:14.5px;font-weight:700;color:${m.dColor};font-variant-numeric:tabular-nums;`)}>
                        {m.delta}
                      </span>
                      <span style={css(`width:52px;text-align:right;font-size:13px;color:var(--ink2);font-variant-numeric:tabular-nums;`)}>
                        {m.next}
                      </span>
                    </div>
                  </Fragment>
                ))}
                {vm.sksdr.noMovs && (
                  <>
                    <span style={css(`padding:10px 0;font-size:13.5px;color:var(--ink2);`)}>
                      {"Aucun mouvement enregistré."}
                    </span>
                  </>
                )}
              </div>
              <span data-skd="5" style={css(`font-size:12.5px;line-height:1.5;color:var(--ink2);text-wrap:pretty;`)}>
                {vm.sksdr.note}
              </span>
            </div>
          </aside>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:24;pointer-events:${vm.skMvPE};visibility:${vm.skMvVis};`)}>
          <div onClick={vm.skCloseMv} style={css(`position:absolute;inset:0;`)} />
          <aside ref={vm.skMvRef} role="dialog" aria-label={vm.skmv.title} style={css(`position:absolute;top:10px;right:10px;bottom:10px;width:470px;border-radius:26px;background:var(--surface);box-shadow:var(--shSheet);display:flex;flex-direction:column;overflow:hidden;`)}>
            <div style={css(`flex:none;display:flex;align-items:flex-start;gap:12px;padding:18px 14px 10px 22px;`)}>
              <button onClick={vm.skCloseMv} aria-label="Retour" style={css(`width:44px;height:44px;border-radius:14px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a13">
                <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
              <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;`)}>
                <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                  {vm.skmv.kicker}
                </span>
                <span style={css(`font-family:'Newsreader',serif;font-size:28px;line-height:1.05;letter-spacing:-0.015em;`)}>
                  {vm.skmv.title}
                </span>
              </div>
            </div>
            <div style={css(`flex:1;min-height:0;overflow-y:auto;padding:4px 22px 14px;display:flex;flex-direction:column;gap:14px;`)}>
              <div style={css(`position:relative;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));height:50px;padding:4px;border-radius:17px;background:var(--sunken);flex:none;`)}>
                <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:calc(4px + ${vm.skmv.kindI} * (100% - 8px) / 3);width:calc((100% - 8px) / 3);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);transition:left 360ms cubic-bezier(.3,.9,.25,1);`)} />
                {vm.skmv.kinds.map((k, i44) => (
                  <Fragment key={i44}>
                    <button onClick={k.tap} aria-pressed={k.on} style={css(`position:relative;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:${k.color};transition:color 200ms ease;`)}>
                      {k.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              <div data-skmvb="1" style={css(`display:flex;align-items:flex-end;justify-content:space-between;gap:12px;`)}>
                <span style={css(`display:flex;flex-direction:column;gap:4px;`)}>
                  <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                    {vm.skmv.label}
                  </span>
                  <span data-skqv="1" style={css(`display:flex;align-items:baseline;gap:6px;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:54px;line-height:.95;letter-spacing:-0.03em;color:${vm.skmv.qColor};font-variant-numeric:tabular-nums lining-nums;transition:color 160ms ease;`)}>
                      {vm.skmv.qty}
                    </span>
                    <span style={css(`width:2px;height:40px;background:var(--accent);animation:caret 1s steps(1) infinite;`)} />
                    <span style={css(`font-size:14px;font-weight:600;color:var(--ink2);`)}>
                      {vm.skmv.unit}
                    </span>
                  </span>
                </span>
                <span data-skres="1" style={css(`display:flex;flex-direction:column;align-items:flex-end;gap:5px;padding-bottom:4px;`)}>
                  <span style={css(`display:flex;align-items:baseline;gap:7px;font-variant-numeric:tabular-nums;`)}>
                    <span style={css(`font-size:14px;color:var(--ink2);`)}>
                      {vm.skmv.cur}
                    </span>
                    <span style={css(`font-size:14.5px;font-weight:700;color:${vm.skmv.dColor};`)}>
                      {vm.skmv.delta}
                    </span>
                    <span style={css(`font-size:12px;color:var(--ink3);`)}>
                      {"→"}
                    </span>
                    <span style={css(`font-family:'Newsreader',serif;font-size:28px;line-height:1;`)}>
                      {vm.skmv.next}
                    </span>
                    <span style={css(`font-size:12px;color:var(--ink2);`)}>
                      {vm.skmv.nUnit}
                    </span>
                  </span>
                  {vm.skmv.hasNSt && (
                    <>
                      <span style={css(`display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:8px;background:${vm.skmv.nBg};color:${vm.skmv.nColor};font-size:11.5px;font-weight:600;transition:background-color 220ms ease, color 220ms ease;`)}>
                        <span style={css(`width:6px;height:6px;border-radius:50%;background:currentColor;`)} />
                        {vm.skmv.nSt}
                      </span>
                    </>
                  )}
                </span>
              </div>
              {vm.skmv.hasErr && (
                <>
                  <div role="alert" style={css(`padding:10px 14px;border-radius:14px;background:var(--dangerSoft);color:var(--dangerInk);font-size:13px;font-weight:500;`)}>
                    {vm.skmv.err}
                  </div>
                </>
              )}
              <div data-skmvb="2" style={css(`display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:6px;`)}>
                {vm.skmv.keys.map((k, i45) => (
                  <Fragment key={i45}>
                    <button onClick={k.tap} aria-label={k.aria} style={css(`height:54px;border-radius:16px;background:var(--raised);box-shadow:var(--shTile);font-size:21px;font-weight:500;color:${k.color};display:grid;place-items:center;transition:transform 90ms ease;`)} className="posx-a20">
                      {k.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              <div data-skmvb="3" style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                <span style={css(`font-size:13.5px;font-weight:600;`)}>
                  {"Motif "}
                  <span style={css(`font-weight:500;color:var(--ink2);`)}>
                    {"· obligatoire"}
                  </span>
                </span>
                <div data-skrs="1" style={css(`display:flex;flex-wrap:wrap;gap:6px;`)}>
                  {vm.skmv.reasons.map((r, i46) => (
                    <Fragment key={i46}>
                      <button onClick={r.tap} style={css(`height:44px;padding:0 14px 0 11px;border-radius:22px;background:${r.bg};color:${r.color};box-shadow:${r.ring};display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:500;white-space:nowrap;transition:background-color 160ms ease, box-shadow 160ms ease;`)} className="posx-a1">
                        <span style={css(`width:${r.ckW};height:16px;overflow:hidden;display:flex;align-items:center;transition:width 220ms cubic-bezier(.3,.9,.25,1);`)}>
                          <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M5 12.5l4.5 4.5L19 7.5" />
                          </svg>
                        </span>
                        {r.label}
                      </button>
                    </Fragment>
                  ))}
                </div>
                <input data-sknote="1" value={vm.skmv.note} onChange={vm.skMvNote} placeholder={vm.skmv.notePh} aria-label="Note" style={css(`width:100%;height:52px;border-radius:16px;background:var(--sunken);box-shadow:${vm.skmv.noteRing};padding:0 15px;font-size:14.5px;font-weight:500;transition:box-shadow 180ms ease;`)} className="posx-f15" />
              </div>
              <span style={css(`font-size:12px;color:var(--ink2);`)}>
                {vm.skmv.meta}
              </span>
            </div>
            <div style={css(`flex:none;display:flex;flex-direction:column;gap:8px;padding:10px 14px 14px;box-shadow:0 -1px 0 var(--line);`)}>
              {vm.skmv.sens && (
                <>
                  <span style={css(`display:flex;align-items:center;gap:8px;padding:0 6px;font-size:12.5px;color:var(--accentInk);`)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                    </svg>
                    {vm.skmv.sensTxt}
                  </span>
                </>
              )}
              <button onClick={vm.skMvOk} style={css(`height:60px;border-radius:19px;background:${vm.skmv.okBg};color:${vm.skmv.okColor};box-shadow:${vm.skmv.okShadow};display:flex;align-items:center;justify-content:center;gap:8px;font-size:15.5px;font-weight:600;transition:background-color 200ms ease, color 200ms ease;`)} className="posx-a14">
                {vm.skmv.ok}
              </button>
            </div>
          </aside>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:30;pointer-events:${vm.skrv.pe};visibility:${vm.skrv.vis};`)}>
          <div onClick={vm.skRvClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.skrv.scrim};transition:opacity 260ms ease;`)} />
          <div ref={vm.skRvRef} role="alertdialog" aria-label={vm.skrv.title} style={css(`position:absolute;left:50%;top:50%;width:620px;margin-left:-310px;transform:translateY(-50%);max-height:640px;border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:26px 26px 20px;display:flex;flex-direction:column;gap:16px;`)}>
            <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;`)}>
              {vm.skrv.title}
            </span>
            {vm.skrv.isReview && (
              <>
                <span style={css(`font-size:13.5px;font-weight:600;color:var(--ink2);`)}>
                  {vm.skrv.sum}
                </span>
                <div style={css(`flex:1;min-height:0;max-height:300px;overflow-y:auto;display:flex;flex-direction:column;`)}>
                  {vm.skrv.lines.map((l, i47) => (
                    <Fragment key={i47}>
                      <div style={css(`display:flex;align-items:center;gap:12px;min-height:52px;box-shadow:0 1px 0 var(--line);font-variant-numeric:tabular-nums;`)}>
                        <span style={css(`flex:1;min-width:0;font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                          {l.name}
                        </span>
                        <span style={css(`font-size:14px;color:var(--ink2);`)}>
                          {l.exp}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink3);`)}>
                          {"→"}
                        </span>
                        <span style={css(`font-family:'Newsreader',serif;font-size:21px;`)}>
                          {l.cnt}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink2);width:64px;`)}>
                          {l.unit}
                        </span>
                        <span style={css(`width:56px;text-align:right;font-size:14.5px;font-weight:700;color:${l.dColor};`)}>
                          {l.diff}
                        </span>
                      </div>
                    </Fragment>
                  ))}
                  {vm.skrv.noDiff && (
                    <>
                      <span style={css(`padding:14px 0;font-size:14px;color:var(--ok);font-weight:600;`)}>
                        {"Aucun écart · toutes les quantités comptées sont conformes."}
                      </span>
                    </>
                  )}
                </div>
                <div style={css(`display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:16px;background:var(--accentSoft);color:var(--accentInk);font-size:13px;line-height:1.45;`)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                  </svg>
                  <span style={css(`text-wrap:pretty;`)}>
                    {vm.skrv.warn}
                  </span>
                </div>
                <div style={css(`display:flex;gap:10px;`)}>
                  <button onClick={vm.skRvClose} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="posx-a0">
                    {"Continuer le comptage"}
                  </button>
                  <button onClick={vm.skInvConfirm} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);box-shadow:0 12px 26px -14px var(--accent);font-size:15.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;`)} className="posx-a14">
                    {vm.skrv.ok}
                  </button>
                </div>
              </>
            )}
            {vm.skrv.isDiscard && (
              <>
                <span style={css(`font-size:14px;line-height:1.5;color:var(--ink2);`)}>
                  {vm.skrv.discardTxt}
                </span>
                <div style={css(`display:flex;gap:10px;`)}>
                  <button onClick={vm.skRvClose} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="posx-a0">
                    {"Retour"}
                  </button>
                  <button onClick={vm.skInvDiscard} style={css(`flex:1;height:60px;border-radius:19px;background:var(--danger);color:#FFF9F3;font-size:15.5px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="posx-a14">
                    {"Abandonner l’inventaire"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        <div style={css(`position:absolute;inset:0;z-index:30;pointer-events:${vm.skih.pe};visibility:${vm.skih.vis};`)}>
          <div onClick={vm.skIhClose} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.skih.scrim};transition:opacity 260ms ease;`)} />
          <div ref={vm.skIhRef} role="dialog" aria-label={vm.skih.title} style={css(`position:absolute;left:50%;top:50%;width:600px;margin-left:-300px;transform:translateY(-50%);max-height:640px;border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:24px 26px 20px;display:flex;flex-direction:column;gap:16px;`)}>
            <div style={css(`display:flex;align-items:flex-start;gap:12px;`)}>
              <span style={css(`flex:1;display:flex;flex-direction:column;gap:4px;`)}>
                <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                  {"Inventaire validé · lecture seule"}
                </span>
                <span style={css(`font-family:'Newsreader',serif;font-size:30px;line-height:1.1;letter-spacing:-0.015em;`)}>
                  {vm.skih.title}
                </span>
              </span>
              <button onClick={vm.skIhClose} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a13">
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:12px 16px;`)}>
              {vm.skih.facts.map((f, i48) => (
                <Fragment key={i48}>
                  <span style={css(`display:flex;flex-direction:column;gap:2px;min-width:0;`)}>
                    <span style={css(`font-size:12px;color:var(--ink2);`)}>
                      {f.k}
                    </span>
                    <span style={css(`font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {f.v}
                    </span>
                  </span>
                </Fragment>
              ))}
            </div>
            <div style={css(`flex:1;min-height:0;max-height:300px;overflow-y:auto;display:flex;flex-direction:column;`)}>
              <span style={css(`font-size:15px;font-weight:600;padding-bottom:4px;`)}>
                {"Écarts appliqués"}
              </span>
              {vm.skih.lines.map((l, i49) => (
                <Fragment key={i49}>
                  <div style={css(`display:flex;align-items:center;gap:12px;min-height:50px;box-shadow:0 1px 0 var(--line);font-variant-numeric:tabular-nums;`)}>
                    <span style={css(`flex:1;min-width:0;font-size:14.5px;font-weight:600;`)}>
                      {l.name}
                    </span>
                    <span style={css(`font-size:14px;color:var(--ink2);`)}>
                      {l.exp}
                    </span>
                    <span style={css(`font-size:12px;color:var(--ink3);`)}>
                      {"→"}
                    </span>
                    <span style={css(`font-family:'Newsreader',serif;font-size:20px;`)}>
                      {l.cnt}
                    </span>
                    <span style={css(`width:56px;text-align:right;font-size:14.5px;font-weight:700;color:${l.dColor};`)}>
                      {l.diff}
                    </span>
                  </div>
                </Fragment>
              ))}
              {vm.skih.noLines && (
                <>
                  <span style={css(`padding:12px 0;font-size:14px;color:var(--ok);font-weight:600;`)}>
                    {"Aucun écart · stock conforme."}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
      <section ref={vm.phRef} data-screen-label="Module à venir" aria-label={vm.ph.name} style={css(`position:absolute;inset:0;z-index:3;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.phOp};transform:translateX(${vm.phX});visibility:${vm.phVis};pointer-events:${vm.phPE};transition:${vm.phTrans};`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div data-phtitle="1" style={css(`flex:none;display:flex;align-items:baseline;gap:14px;padding:4px 28px 14px 30px;min-width:0;`)}>
          <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
            {vm.ph.name}
          </h1>
          <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
            {vm.ph.sub}
          </span>
        </div>
        <div data-phbody="1" style={css(`flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 40px 70px;`)}>
          <span style={css(`width:92px;height:92px;border-radius:30px;background:${vm.ph.chipBg};color:var(--ink);display:grid;place-items:center;`)}>
            <svg width="38" height="38" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;`)}>
              <path d={vm.ph.d1} />
              <path d={vm.ph.d2} />
              <path d={vm.ph.d3} />
            </svg>
          </span>
          <span style={css(`margin-top:24px;font-family:'Newsreader',serif;font-style:italic;font-size:32px;line-height:1.1;letter-spacing:-0.01em;`)}>
            {"Module en préparation"}
          </span>
          <span style={css(`margin-top:10px;max-width:440px;font-size:14.5px;line-height:1.5;color:var(--ink2);text-wrap:pretty;`)}>
            {vm.ph.text}
          </span>
          <div style={css(`margin-top:30px;display:flex;gap:10px;`)}>
            <button onClick={vm.openMenu} style={css(`height:60px;padding:0 26px 0 22px;border-radius:19px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;gap:10px;font-size:15.5px;font-weight:600;box-shadow:0 12px 26px -14px var(--accent);white-space:nowrap;transition:transform 140ms ease;`)} className="posx-a0">
              <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:currentColor;`)}>
                <rect x="3" y="3" width="7.5" height="7.5" rx="2.2" />
                <rect x="13.5" y="3" width="7.5" height="7.5" rx="2.2" />
                <rect x="3" y="13.5" width="7.5" height="7.5" rx="2.2" />
                <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2.2" />
              </svg>
              {" Retour au menu "}
            </button>
            <button onClick={vm.goCaisse} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;transition:transform 140ms ease;white-space:nowrap;`)} className="posx-a0">
              {"Ouvrir la caisse"}
            </button>
          </div>
        </div>
      </section>
      <section ref={vm.stRef} data-screen-label="Paramètres" aria-label="Paramètres" style={css(`position:absolute;inset:0;z-index:3;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.stOp};transform:translateX(${vm.stX});visibility:${vm.stVis};pointer-events:${vm.stPE};transition:${vm.stTrans};`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div data-sttitle="1" style={css(`flex:none;display:flex;align-items:baseline;gap:14px;padding:4px 28px 14px 30px;min-width:0;`)}>
          <h1 style={css(`margin:0;font-family:'Newsreader',serif;font-weight:400;font-size:42px;line-height:1;letter-spacing:-0.025em;white-space:nowrap;`)}>
            {"Paramètres"}
          </h1>
          <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:19px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
            {vm.stSubtitle}
          </span>
        </div>
        <div style={css(`flex:1;min-height:0;display:flex;gap:18px;padding:0 24px 22px 24px;`)}>
          <aside aria-label="Sections des paramètres" style={css(`width:var(--st-aside, 272px);flex:none;border-radius:26px;background:var(--sunken);display:flex;flex-direction:column;min-height:0;padding:8px;`)}>
            <nav style={css(`position:relative;display:flex;flex-direction:column;gap:2px;`)}>
              <span aria-hidden="true" style={css(`position:absolute;left:0;right:0;top:${vm.stThumbY}px;height:52px;border-radius:17px;background:var(--raised);box-shadow:var(--shTile);pointer-events:none;transition:top 380ms cubic-bezier(.3,.9,.25,1);`)} />
              {vm.stNav.map((n, i50) => (
                <Fragment key={i50}>
                  <button data-stnav={n.id} onClick={n.tap} aria-current={n.cur} style={css(`position:relative;flex:none;height:52px;border-radius:17px;display:flex;align-items:center;gap:12px;padding:0 14px 0 13px;text-align:left;color:${n.color};transition:color 200ms ease, transform 140ms ease;`)} className="posx-a14">
                    <svg width="20" height="20" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d={n.d1} />
                      <path d={n.d2} />
                      <path d={n.d3} />
                    </svg>
                    <span style={css(`flex:1;min-width:0;font-size:14.5px;font-weight:600;letter-spacing:-0.005em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {n.name}
                    </span>
                    <span aria-hidden="true" style={css(`width:8px;height:8px;border-radius:50%;flex:none;background:var(--accent);opacity:${n.dotOp};transform:scale(${n.dotS});transition:opacity 200ms ease, transform 320ms cubic-bezier(.3,1.5,.5,1);`)} />
                  </button>
                </Fragment>
              ))}
            </nav>
            <div style={css(`margin-top:auto;padding:12px 10px 6px;display:flex;flex-direction:column;gap:8px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                {"Portée des réglages"}
              </span>
              {vm.stScopes.map((c, i51) => (
                <Fragment key={i51}>
                  <span style={css(`display:flex;align-items:center;gap:9px;font-size:12.5px;color:var(--ink2);min-width:0;`)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--ink);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d={c.d} />
                    </svg>
                    <span style={css(`font-weight:600;color:var(--ink);`)}>
                      {c.name}
                    </span>
                    <span style={css(`white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {c.sub}
                    </span>
                  </span>
                </Fragment>
              ))}
              <span style={css(`margin-top:3px;font-size:12px;line-height:1.4;color:var(--ink2);text-wrap:pretty;`)}>
                {vm.stAccessNote}
              </span>
            </div>
          </aside>
          <div style={css(`position:relative;flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;`)}>
            <div ref={vm.stPaneRef} style={css(`flex:1;min-height:0;overflow-y:auto;padding:0 12px 120px 10px;`)}>
              <div data-stg="head" style={css(`display:flex;align-items:center;gap:12px;min-height:60px;margin-bottom:8px;`)}>
                <span style={css(`display:flex;align-items:baseline;gap:12px;flex:1;min-width:0;`)}>
                  <span style={css(`font-family:'Newsreader',serif;font-size:31px;line-height:1.1;letter-spacing:-0.02em;white-space:nowrap;`)}>
                    {vm.stHead.name}
                  </span>
                  <span style={css(`font-family:'Newsreader',serif;font-style:italic;font-size:17px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                    {vm.stHead.sub}
                  </span>
                </span>
                {vm.stIs.printers && (
                  <>
                    <button data-prnew="1" onClick={vm.prNew} style={css(`height:52px;padding:0 20px 0 16px;border-radius:26px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;gap:9px;font-size:14.5px;font-weight:600;white-space:nowrap;flex:none;box-shadow:0 12px 26px -14px var(--accent);opacity:${vm.prNewOp};transition:transform 140ms ease;`)} className="posx-a3">
                      <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                      {"Ajouter une imprimante"}
                    </button>
                  </>
                )}
              </div>
              {vm.stIs.printers && (
                <>
                  <div style={css(`display:flex;flex-direction:column;gap:12px;`)}>
                    {vm.prWarn && (
                      <>
                        <div data-stg="w" style={css(`display:flex;gap:11px;align-items:center;padding:13px 16px;border-radius:18px;background:var(--accentSoft);color:var(--accentInk);font-size:13.5px;line-height:1.4;`)}>
                          <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d="M12 3.5l9 16H3z" />
                            <path d="M12 10v4M12 17h.01" />
                          </svg>
                          <span>
                            {vm.prWarnMsg}
                          </span>
                        </div>
                      </>
                    )}
                    <div data-stg="c" style={css(`display:grid;grid-template-columns:var(--pr-cols, 48px minmax(0, 1fr) 220px 184px 124px 60px 16px);gap:12px;padding:0 14px 0 12px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                      <span />
                      <span>
                        {"Imprimante"}
                      </span>
                      <span>
                        {"Destinations"}
                      </span>
                      <span>
                        {"État"}
                      </span>
                      <span />
                      <span style={css(`text-align:center;`)}>
                        {"Active"}
                      </span>
                      <span />
                    </div>
                    <div data-stg="l" style={css(`display:flex;flex-direction:column;gap:4px;`)}>
                      {vm.prRows.map((p, i52) => (
                        <Fragment key={i52}>
                          <div role="button" tabIndex={0} data-prrow={p.id} onClick={p.open} aria-label={p.aria} style={css(`display:grid;grid-template-columns:var(--pr-cols, 48px minmax(0, 1fr) 220px 184px 124px 60px 16px);gap:12px;align-items:center;height:76px;padding:0 14px 0 12px;border-radius:20px;background:${p.bg};cursor:pointer;user-select:none;-webkit-user-select:none;transition:background-color 260ms ease;`)} className="posx-a7">
                            <span style={css(`position:relative;width:48px;height:48px;border-radius:15px;background:var(--sunken);color:${p.nameColor};display:grid;place-items:center;`)}>
                              <svg width="22" height="22" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;`)}>
                                <path d="M7 8.5V4h10v4.5" />
                                <path d="M6.5 17H4.5A1.5 1.5 0 0 1 3 15.5V10a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 10v5.5a1.5 1.5 0 0 1-1.5 1.5h-2" />
                                <path d="M7 13.5h10V20H7z" />
                              </svg>
                              <span data-paper={p.id} style={css(`position:absolute;left:50%;top:34px;width:12px;height:0;margin-left:-6px;border-radius:0 0 3px 3px;background:var(--raised);box-shadow:0 2px 4px rgba(40,25,10,0.2);`)} />
                            </span>
                            <div style={css(`display:flex;flex-direction:column;gap:3px;min-width:0;`)}>
                              <span style={css(`font-size:15.5px;font-weight:600;letter-spacing:-0.01em;color:${p.nameColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:color 220ms ease;`)}>
                                {p.name}
                              </span>
                              <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                {p.sub}
                              </span>
                            </div>
                            <div style={css(`display:flex;flex-wrap:wrap;gap:5px;min-width:0;`)}>
                              {p.dests.map((d, i53) => (
                                <Fragment key={i53}>
                                  <span style={css(`height:26px;padding:0 9px;border-radius:9px;background:var(--sunken);font-size:12px;font-weight:600;display:flex;align-items:center;color:${p.destColor};`)}>
                                    {d.label}
                                  </span>
                                </Fragment>
                              ))}
                            </div>
                            <span style={css(`display:flex;align-items:center;gap:9px;font-size:13.5px;font-weight:500;color:${p.stColor};min-width:0;transition:color 220ms ease;`)}>
                              <span style={css(`width:8px;height:8px;border-radius:50%;flex:none;background:${p.dot};box-shadow:0 0 0 4px ${p.halo};transition:background-color 220ms ease, box-shadow 220ms ease;`)} />
                              <span style={css(`white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                                {p.stLabel}
                              </span>
                            </span>
                            <button data-prtest={p.id} onClick={p.test} aria-label={p.testAria} style={css(`height:44px;border-radius:14px;background:${p.testBg};color:${p.testColor};display:flex;align-items:center;justify-content:center;gap:7px;font-size:13.5px;font-weight:600;white-space:nowrap;transition:background-color 200ms ease, color 200ms ease, transform 120ms ease;`)} className="posx-a1">
                              {p.tIdle && (
                                <>
                                  <svg width="15" height="15" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                                    <path d="M7 8.5V4h10v4.5" />
                                    <path d="M7 13.5h10V20H7z" />
                                  </svg>
                                </>
                              )}
                              {p.tRun && (
                                <>
                                  <span style={css(`width:14px;height:14px;border-radius:50%;flex:none;border:2px solid currentColor;border-right-color:transparent;animation:dyspin .8s linear infinite;`)} />
                                </>
                              )}
                              {p.tOk && (
                                <>
                                  <svg width="15" height="15" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;`)}>
                                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                                  </svg>
                                </>
                              )}
                              {p.tErr && (
                                <>
                                  <svg width="14" height="14" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;`)}>
                                    <path d="M6 6l12 12M18 6L6 18" />
                                  </svg>
                                </>
                              )}
                              {" "}
                              {p.testLabel}
                              {" "}
                            </button>
                            <button role="switch" aria-checked={p.on} aria-label={p.onAria} onClick={p.toggle} style={css(`width:60px;height:48px;display:grid;place-items:center;border-radius:14px;`)}>
                              <span style={css(`position:relative;width:52px;height:30px;border-radius:15px;background:${p.track};transition:background-color 220ms ease;`)}>
                                <span style={css(`position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:#FFFDFA;box-shadow:0 1px 3px rgba(20,10,0,0.28);transform:translateX(${p.knobX});transition:transform 280ms cubic-bezier(.3,1.35,.5,1);`)} />
                              </span>
                            </button>
                            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`justify-self:end;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                    <span data-stg="n" style={css(`padding:4px 14px;font-size:12.5px;line-height:1.45;color:var(--ink2);text-wrap:pretty;`)}>
                      {"Chaque bon part vers l’imprimante de sa destination, selon la préparation définie pour chaque produit. Touchez une ligne pour modifier sa connexion."}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
      <section ref={vm.menuRef} data-screen-label="Menu principal" aria-label="Menu principal" aria-hidden={vm.menuHidden} style={css(`position:absolute;inset:0;z-index:20;background:var(--canvas);display:flex;flex-direction:column;opacity:${vm.mOp};transform:scale(${vm.mScale});visibility:${vm.mVis};pointer-events:${vm.mPE};transition:${vm.mTrans};`)}>
        <header style={css(`height:70px;flex:none;display:flex;align-items:center;gap:14px;padding:0 28px 0 26px;`)}>
          <button onClick={vm.toggleMenu} aria-label={vm.menuAria} aria-expanded={vm.menuOpen} style={css(`display:flex;align-items:center;gap:11px;flex:none;height:52px;margin-left:-8px;padding:0 12px 0 8px;border-radius:18px;background:${vm.logoBg};text-align:left;transition:background-color 200ms ease, transform 140ms ease;`)} className="posx-a0">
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
          <button data-nwind="1" data-testid="gateway-status" data-state={vm.nwState} onClick={vm.nwTap} aria-label={vm.nwAria} aria-expanded={vm.nwPopOpen} style={css(`height:46px;padding:0 ${vm.nwPadR} 0 14px;border-radius:23px;background:${vm.nwBg};color:${vm.nwColor};display:flex;align-items:center;gap:9px;flex:none;max-width:290px;min-width:0;transition:background-color 320ms ease, color 320ms ease, padding 320ms ease;`)} className="posx-a1">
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
          <button onClick={vm.toggleTheme} aria-label={vm.themeLabel} style={css(`width:46px;height:46px;border-radius:23px;background:var(--sunken);display:grid;place-items:center;flex:none;transition:transform 160ms ease;`)} className="posx-a2">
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
          <button onClick={vm.openSwitch} aria-label={vm.chipAria} style={css(`display:flex;align-items:center;gap:10px;padding:4px 14px 4px 4px;border-radius:24px;background:var(--sunken);flex:none;text-align:left;transition:transform 140ms ease;`)} className="posx-a3">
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
        <div style={css(`flex:1;min-height:0;display:flex;gap:34px;padding:6px 26px 26px 30px;`)}>
          <div data-mleft="1" style={css(`width:var(--m-left, 350px);flex:none;display:flex;flex-direction:column;min-height:0;`)}>
            <span style={css(`margin-top:8px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
              {"Menu principal · "}
              {vm.termName}
            </span>
            <h1 style={css(`margin:14px 0 0;font-family:'Newsreader',serif;font-weight:400;font-size:60px;line-height:.98;letter-spacing:-0.03em;display:flex;flex-direction:column;`)}>
              <span>
                {vm.greet}
                {","}
              </span>
              <span style={css(`font-style:italic;`)}>
                {vm.sesFirst}
                {"."}
              </span>
            </h1>
            <span style={css(`margin-top:14px;font-family:'Newsreader',serif;font-style:italic;font-size:19px;line-height:1.3;color:var(--ink2);`)}>
              {vm.serviceLine}
            </span>
            <div style={css(`margin-top:auto;border-radius:24px;background:var(--sunken);padding:16px;display:flex;flex-direction:column;gap:14px;`)}>
              <div style={css(`display:flex;align-items:center;gap:12px;`)}>
                <span style={css(`width:50px;height:50px;border-radius:50%;background:var(--ink);color:var(--canvas);display:grid;place-items:center;font-size:16px;font-weight:600;letter-spacing:.02em;flex:none;`)}>
                  {vm.sesInitials}
                </span>
                <span style={css(`display:flex;flex-direction:column;flex:1;min-width:0;gap:2px;`)}>
                  <span style={css(`font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                    {vm.sesName}
                  </span>
                  <span style={css(`font-size:12.5px;color:var(--ink2);white-space:nowrap;`)}>
                    {vm.sesRoleLine}
                  </span>
                </span>
                <span style={css(`align-self:flex-start;padding-top:4px;font-size:12px;color:var(--ink2);white-space:nowrap;`)}>
                  {vm.sesSince}
                </span>
              </div>
              {vm.hasGrants && (
                <>
                  <div style={css(`display:flex;flex-direction:column;gap:6px;`)}>
                    <span style={css(`padding:0 2px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                      {"Accès accordés"}
                    </span>
                    {vm.grants.map((g, i54) => (
                      <Fragment key={i54}>
                        <div data-grant={g.perm} style={css(`display:flex;align-items:center;gap:10px;min-height:52px;border-radius:15px;background:var(--surface);padding:4px 4px 4px 12px;`)}>
                          <span style={css(`width:24px;height:24px;border-radius:50%;background:var(--okSoft);color:var(--ok);display:grid;place-items:center;flex:none;`)}>
                            <svg width="13" height="13" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round;`)}>
                              <path d="M5 12.5l4.5 4.5L19 7.5" />
                            </svg>
                          </span>
                          <span style={css(`display:flex;flex-direction:column;flex:1;min-width:0;gap:1px;`)}>
                            <span style={css(`font-size:14px;font-weight:600;`)}>
                              {g.name}
                            </span>
                            <span style={css(`font-size:12px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                              {g.sub}
                            </span>
                          </span>
                          <button onClick={g.revoke} aria-label={g.aria} style={css(`width:44px;height:44px;border-radius:12px;display:grid;place-items:center;flex:none;color:var(--ink2);`)} className="posx-a7">
                            <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                              <path d="M6 6l12 12M18 6L6 18" />
                            </svg>
                          </button>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                </>
              )}
              <div style={css(`display:grid;grid-template-columns:minmax(0, 1.3fr) minmax(0, 1fr);gap:8px;`)}>
                <button onClick={vm.openSwitch} style={css(`height:58px;border-radius:18px;background:var(--raised);box-shadow:var(--shTile);display:flex;align-items:center;justify-content:center;gap:9px;font-size:14.5px;font-weight:600;white-space:nowrap;transition:transform 140ms ease;`)} className="posx-a0">
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M4 8.5h13.5M14 5l3.5 3.5L14 12" />
                    <path d="M20 15.5H6.5M10 12l-3.5 3.5L10 19" />
                  </svg>
                  {" Changer d’opérateur "}
                </button>
                <button data-testid="operator-lock" onClick={vm.lockPos} style={css(`height:58px;border-radius:18px;background:var(--ink);color:var(--canvas);display:flex;align-items:center;justify-content:center;gap:9px;font-size:14.5px;font-weight:600;transition:transform 140ms ease;`)} className="posx-a0">
                  <svg width="17" height="17" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M5.5 11h13v9.5h-13z" />
                    <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
                  </svg>
                  {" Verrouiller "}
                </button>
              </div>
            </div>
          </div>
          <div style={css(`flex:1;min-width:0;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));grid-template-rows:repeat(4, minmax(0, 1fr));gap:12px;`)}>
            {vm.mods.map((m, i55) => (
              <Fragment key={i55}>
                <button data-mod={m.id} onClick={m.tap} aria-label={m.aria} style={css(`position:relative;min-width:0;border-radius:24px;background:${m.bg};color:${m.color};box-shadow:${m.shadow};display:flex;align-items:center;gap:18px;padding:0 22px 0 20px;text-align:left;overflow:hidden;transition:box-shadow 220ms ease, background-color 220ms ease, transform 150ms cubic-bezier(.2,.8,.2,1);`)} className="posx-h21 posx-a11">
                  <span style={css(`width:62px;height:62px;border-radius:20px;flex:none;background:${m.chipBg};color:${m.chipInk};display:grid;place-items:center;`)}>
                    <svg width="26" height="26" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d={m.d1} />
                      <path d={m.d2} />
                      <path d={m.d3} />
                    </svg>
                  </span>
                  <span style={css(`display:flex;flex-direction:column;flex:1;min-width:0;`)}>
                    <span style={css(`font-family:'Newsreader',serif;font-size:27px;line-height:1.05;letter-spacing:-0.015em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {m.name}
                    </span>
                    <span style={css(`margin-top:5px;font-size:13px;color:${m.descColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                      {m.desc}
                    </span>
                    {m.hasSt && (
                      <>
                        <span style={css(`margin-top:10px;align-self:flex-start;display:flex;align-items:center;gap:6px;height:26px;padding:0 10px 0 8px;border-radius:9px;background:${m.stBg};color:${m.stColor};font-size:12px;font-weight:600;white-space:nowrap;`)}>
                          <svg width="13" height="13" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                            <path d={m.stD} />
                          </svg>
                          {m.st}
                          {" "}
                        </span>
                      </>
                    )}
                  </span>
                  <span style={css(`position:absolute;top:14px;right:18px;font-size:12px;font-weight:600;color:${m.numColor};font-variant-numeric:tabular-nums;`)}>
                    {m.num}
                  </span>
                  <span style={css(`position:absolute;inset:0;border-radius:24px;box-shadow:${m.ring};pointer-events:none;transition:box-shadow 180ms ease;`)} />
                </button>
              </Fragment>
            ))}
          </div>
        </div>
      </section>
      <div style={css(`position:absolute;inset:0;z-index:40;pointer-events:${vm.shPE};visibility:${vm.shVis};`)}>
        <div onClick={vm.closeSheet} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.shScrim};transition:opacity 260ms ease;`)} />
        <div ref={vm.sheetRef} role="dialog" aria-label={vm.sh.name} style={css(`position:absolute;left:max(20px, calc(50% - 400px));top:max(20px, calc(50% - 324px));width:min(800px, calc(100% - 40px));height:min(648px, calc(100% - 40px));border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);overflow:hidden;transform-origin:0 0;display:flex;`)}>
          <div ref={vm.sheetInnerRef} style={css(`display:flex;flex:1;min-width:0;`)}>
            <div style={css(`width:280px;flex:none;background:${vm.sh.bg};padding:30px 26px 26px 28px;display:flex;flex-direction:column;position:relative;overflow:hidden;`)}>
              <span style={css(`position:absolute;left:-60px;bottom:-90px;width:260px;height:260px;border-radius:50%;background:rgba(255,255,255,0.18);`)} />
              <span style={css(`position:relative;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                {vm.sh.cat}
              </span>
              <h2 style={css(`position:relative;margin:12px 0 0;font-family:'Newsreader',serif;font-weight:400;font-size:40px;line-height:1.02;letter-spacing:-0.025em;text-wrap:balance;`)}>
                {vm.sh.name}
              </h2>
              <p style={css(`position:relative;margin:12px 0 0;font-size:14px;line-height:1.45;color:var(--ink2);text-wrap:pretty;`)}>
                {vm.sh.desc}
              </p>
              <div style={css(`position:relative;margin-top:14px;display:flex;align-items:baseline;gap:5px;`)}>
                <span style={css(`font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                  {vm.sh.base}
                </span>
                <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                  {"DT · prix de base"}
                </span>
              </div>
              <div style={css(`position:relative;margin-top:auto;display:flex;flex-direction:column;gap:10px;`)}>
                <span style={css(`font-size:12.5px;font-weight:600;color:var(--ink2);`)}>
                  {"Quantité"}
                </span>
                <div style={css(`display:flex;align-items:center;justify-content:space-between;background:var(--surface);border-radius:22px;padding:6px;box-shadow:var(--shTile);`)}>
                  <button onClick={vm.sheetDec} aria-label="Moins" style={css(`width:56px;height:56px;border-radius:17px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                    <svg width="20" height="20" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                      <path d="M5 12h14" />
                    </svg>
                  </button>
                  <span style={css(`overflow:hidden;height:44px;display:grid;place-items:center;min-width:60px;`)}>
                    <span data-shqty="1" style={css(`font-family:'Newsreader',serif;font-size:36px;line-height:1;font-variant-numeric:tabular-nums lining-nums;`)}>
                      {vm.sh.qty}
                    </span>
                  </span>
                  <button onClick={vm.sheetInc} aria-label="Plus" style={css(`width:56px;height:56px;border-radius:17px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                    <svg width="20" height="20" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>
            <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;`)}>
              <div style={css(`display:flex;justify-content:space-between;align-items:center;padding:18px 18px 6px 30px;`)}>
                <span style={css(`font-size:15px;font-weight:600;`)}>
                  {vm.sh.headline}
                </span>
                <button onClick={vm.closeSheet} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;`)} className="posx-a13">
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              <div style={css(`flex:1;min-height:0;overflow-y:auto;padding:6px 30px 18px;display:flex;flex-direction:column;gap:22px;`)}>
                {vm.sh.groups.map((g, i56) => (
                  <Fragment key={i56}>
                    <div data-group={g.id} style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                      <div style={css(`display:flex;align-items:baseline;gap:10px;`)}>
                        <span style={css(`font-size:15px;font-weight:600;`)}>
                          {g.name}
                        </span>
                        <span style={css(`font-size:12px;font-weight:600;color:${g.tagColor};`)}>
                          {g.tag}
                        </span>
                      </div>
                      <div style={css(`display:flex;flex-wrap:wrap;gap:8px;`)}>
                        {g.opts.map((o, i57) => (
                          <Fragment key={i57}>
                            <button onClick={o.tap} aria-pressed={o.on} style={css(`min-height:48px;padding:0 16px;border-radius:14px;background:${o.bg};color:${o.color};box-shadow:${o.ring};display:flex;align-items:center;gap:8px;font-size:14.5px;font-weight:500;transition:background-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 120ms ease;`)} className="posx-a1">
                              <span>
                                {o.label}
                              </span>
                              {o.hasDelta && (
                                <>
                                  <span style={css(`font-size:12.5px;font-weight:500;color:${o.deltaColor};font-variant-numeric:tabular-nums;`)}>
                                    {o.delta}
                                  </span>
                                </>
                              )}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  </Fragment>
                ))}
                <div style={css(`display:flex;flex-direction:column;gap:10px;`)}>
                  <div style={css(`display:flex;align-items:baseline;gap:10px;`)}>
                    <span style={css(`font-size:15px;font-weight:600;`)}>
                      {"Instructions spéciales"}
                    </span>
                    <span style={css(`font-size:12px;font-weight:600;color:var(--ink2);`)}>
                      {"Transmises en préparation"}
                    </span>
                  </div>
                  <div style={css(`display:flex;flex-wrap:wrap;gap:8px;`)}>
                    {vm.sh.chips.map((o, i58) => (
                      <Fragment key={i58}>
                        <button onClick={o.tap} aria-pressed={o.on} style={css(`min-height:44px;padding:0 15px;border-radius:22px;background:${o.bg};color:${o.color};box-shadow:${o.ring};font-size:14px;font-weight:500;transition:background-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 120ms ease;`)} className="posx-a1">
                          {o.label}
                        </button>
                      </Fragment>
                    ))}
                  </div>
                  <label style={css(`display:flex;align-items:center;gap:10px;height:50px;border-radius:15px;background:var(--sunken);padding:0 16px;cursor:text;`)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--ink2);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                      <path d="M4 20h4L19 9l-4-4L4 16z" />
                    </svg>
                    <input value={vm.sh.text} onChange={vm.sheetText} placeholder="Autre instruction…" aria-label="Autre instruction" style={css(`flex:1;min-width:0;font-size:14.5px;`)} />
                  </label>
                </div>
              </div>
              <div style={css(`padding:12px 18px 18px 30px;display:flex;gap:10px;box-shadow:0 -1px 0 var(--line);`)}>
                {vm.sh.isEdit && (
                  <>
                    <button onClick={vm.sheetRemove} aria-label="Retirer du ticket" style={css(`width:60px;height:60px;flex:none;border-radius:19px;background:var(--dangerSoft);color:var(--dangerInk);display:grid;place-items:center;`)} className="posx-a8">
                      <svg width="19" height="19" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
                      </svg>
                    </button>
                  </>
                )}
                <button data-shok="1" onClick={vm.sheetConfirm} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;justify-content:space-between;padding:0 22px;font-size:16px;font-weight:600;opacity:${vm.sh.ctaOp};box-shadow:0 12px 26px -14px var(--accent);transition:opacity 200ms ease, transform 140ms ease;`)} className="posx-a14">
                  <span>
                    {vm.sh.cta}
                  </span>
                  <span style={css(`font-variant-numeric:tabular-nums;`)}>
                    {vm.sh.total}
                    {" DT"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div style={css(`position:absolute;inset:0;z-index:50;pointer-events:${vm.prPE};visibility:${vm.prVis};`)}>
        <div onClick={vm.closePr} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.prScrim};transition:opacity 260ms ease;`)} />
        <aside ref={vm.prRef} role="dialog" aria-label={vm.pf.title} style={css(`position:absolute;top:10px;right:10px;bottom:10px;width:480px;border-radius:26px;background:var(--surface);box-shadow:var(--shSheet);display:flex;flex-direction:column;overflow:hidden;`)}>
          <div style={css(`flex:none;display:flex;align-items:center;gap:14px;padding:18px 14px 12px 22px;`)}>
            <span style={css(`width:54px;height:54px;border-radius:17px;flex:none;background:var(--sunken);display:grid;place-items:center;`)}>
              <svg width="24" height="24" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;`)}>
                <path d="M7 8.5V4h10v4.5" />
                <path d="M6.5 17H4.5A1.5 1.5 0 0 1 3 15.5V10a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 10v5.5a1.5 1.5 0 0 1-1.5 1.5h-2" />
                <path d="M7 13.5h10V20H7z" />
              </svg>
            </span>
            <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);`)}>
                {vm.pf.kicker}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:29px;line-height:1.04;letter-spacing:-0.015em;color:${vm.pf.titleColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                {vm.pf.title}
              </span>
            </div>
            <button onClick={vm.closePr} aria-label="Fermer" style={css(`width:48px;height:48px;border-radius:16px;background:var(--sunken);display:grid;place-items:center;flex:none;`)} className="posx-a13">
              <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;`)}>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div ref={vm.prBodyRef} style={css(`position:relative;flex:1;min-height:0;overflow-y:auto;padding:8px 22px 28px;display:flex;flex-direction:column;gap:24px;`)}>
            <div data-prsec="name" style={css(`display:grid;grid-template-columns:minmax(0, 1fr);gap:8px;`)}>
              {vm.pfName.map((f, i59) => (
                <Fragment key={i59}>
                  <label data-sf={f.k} style={css(`position:relative;display:flex;flex-direction:column;gap:6px;grid-column:${f.span};min-width:0;`)}>
                    <input value={f.val} onChange={f.on} disabled={f.ro} placeholder={f.ph} aria-label={f.label} style={css(`width:100%;height:62px;border-radius:17px;background:${f.bg};box-shadow:${f.sh};padding:22px 16px 0;font-size:15.5px;font-weight:600;color:${f.color};transition:background-color 180ms ease, box-shadow 180ms ease;`)} className="posx-f15" />
                    <span style={css(`position:absolute;left:16px;top:11px;font-size:12px;color:var(--ink2);pointer-events:none;`)}>
                      {f.label}
                    </span>
                    {f.hasErr && (
                      <>
                        <span style={css(`font-size:12.5px;color:var(--dangerInk);padding:0 6px;`)}>
                          {f.err}
                        </span>
                      </>
                    )}
                  </label>
                </Fragment>
              ))}
            </div>
            <div data-prsec="dest" style={css(`display:flex;flex-direction:column;gap:10px;`)}>
              <div style={css(`display:flex;align-items:baseline;justify-content:space-between;gap:10px;`)}>
                <span style={css(`font-size:15px;font-weight:600;`)}>
                  {"Destinations"}
                </span>
                <span style={css(`font-size:12px;font-weight:600;color:var(--accentInk);`)}>
                  {vm.pf.destTag}
                </span>
              </div>
              <div data-pfdest="1" style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px;`)}>
                {vm.pf.dests.map((d, i60) => (
                  <Fragment key={i60}>
                    <button onClick={d.tap} aria-pressed={d.on} style={css(`height:66px;border-radius:17px;background:${d.bg};box-shadow:${d.ring};display:flex;align-items:center;gap:11px;padding:0 12px 0 14px;font-size:15px;font-weight:600;color:${d.color};text-align:left;transition:background-color 180ms ease, box-shadow 180ms ease, color 180ms ease, transform 120ms ease;`)} className="posx-a0">
                      <svg width="20" height="20" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;`)}>
                        <path d={d.d1} />
                        <path d={d.d2} />
                      </svg>
                      <span style={css(`flex:1;min-width:0;`)}>
                        {d.label}
                      </span>
                      <span style={css(`width:22px;height:22px;border-radius:50%;flex:none;background:var(--accent);color:var(--onAccent);display:grid;place-items:center;transform:scale(${d.ckS});opacity:${d.ckOp};transition:transform 260ms cubic-bezier(.3,1.5,.5,1), opacity 160ms ease;`)}>
                        <svg width="12" height="12" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      </span>
                    </button>
                  </Fragment>
                ))}
              </div>
              <span style={css(`font-size:12.5px;line-height:1.4;color:${vm.pf.destMsgColor};padding:0 6px;`)}>
                {vm.pf.destMsg}
              </span>
            </div>
            <div data-prsec="conn" style={css(`display:flex;flex-direction:column;gap:10px;`)}>
              <span style={css(`font-size:15px;font-weight:600;`)}>
                {"Connexion"}
              </span>
              <div style={css(`position:relative;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));height:52px;border-radius:17px;background:${vm.pfConn.bg};box-shadow:${vm.pfConn.ring};padding:4px;`)}>
                <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:calc(4px + ${vm.pfConn.i} * (100% - 8px) / 3);width:calc((100% - 8px) / 3);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);opacity:${vm.pfConn.thOp};transition:left 360ms cubic-bezier(.3,.9,.25,1), opacity 200ms ease;`)} />
                {vm.pfConn.opts.map((o, i61) => (
                  <Fragment key={i61}>
                    <button onClick={o.tap} aria-pressed={o.on} style={css(`position:relative;min-width:0;border-radius:13px;display:flex;align-items:center;justify-content:center;padding:0 6px;font-size:14px;font-weight:600;color:${o.color};white-space:nowrap;transition:color 200ms ease, transform 120ms ease;`)} className="posx-a3">
                      {o.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              <span style={css(`font-size:12.5px;line-height:1.4;color:var(--ink2);padding:0 6px;`)}>
                {vm.pf.connHint}
              </span>
            </div>
            <button data-prsec="on" role="switch" aria-checked={vm.pf.on} onClick={vm.pfOnTog} style={css(`display:flex;align-items:center;gap:14px;min-height:64px;padding:0 6px;border-radius:17px;text-align:left;`)} className="posx-a7">
              <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                <span style={css(`font-size:15px;font-weight:600;`)}>
                  {vm.pf.onTitle}
                </span>
                <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                  {vm.pf.onSub}
                </span>
              </span>
              <span style={css(`position:relative;width:52px;height:30px;border-radius:15px;flex:none;background:${vm.pf.onTrack};transition:background-color 220ms ease;`)}>
                <span style={css(`position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:#FFFDFA;box-shadow:0 1px 3px rgba(20,10,0,0.28);transform:translateX(${vm.pf.onKnob});transition:transform 280ms cubic-bezier(.3,1.35,.5,1);`)} />
              </span>
            </button>
            <div data-prsec="adv" style={css(`border-radius:20px;background:var(--canvas);display:flex;flex-direction:column;`)}>
              <button onClick={vm.pfAdvTog} aria-expanded={vm.pf.adv} style={css(`display:flex;align-items:center;gap:12px;min-height:66px;padding:0 16px;text-align:left;border-radius:20px;`)}>
                <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                  <span style={css(`font-size:15px;font-weight:600;`)}>
                    {"Réglages de connexion avancés"}
                  </span>
                  <span style={css(`font-size:12.5px;color:${vm.pf.advSubColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`)}>
                    {vm.pf.advSub}
                  </span>
                </span>
                <svg width="18" height="18" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:var(--ink2);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;transform:rotate(${vm.pf.advRot});transition:transform 300ms cubic-bezier(.3,.9,.25,1);`)}>
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
              {vm.pf.adv && (
                <>
                  <div data-pradv="1" style={css(`display:flex;flex-direction:column;gap:14px;padding:0 12px 14px;overflow:hidden;`)}>
                    <div style={css(`display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px;`)}>
                      {vm.pfAddr.map((f, i62) => (
                        <Fragment key={i62}>
                          <label data-sf={f.k} style={css(`position:relative;display:flex;flex-direction:column;gap:6px;grid-column:${f.span};min-width:0;`)}>
                            <input value={f.val} onChange={f.on} disabled={f.ro} placeholder={f.ph} aria-label={f.label} style={css(`width:100%;height:62px;border-radius:17px;background:${f.bg};box-shadow:${f.sh};padding:22px 16px 0;font-size:15.5px;font-weight:600;color:${f.color};transition:background-color 180ms ease, box-shadow 180ms ease;`)} className="posx-f15" />
                            <span style={css(`position:absolute;left:16px;top:11px;font-size:12px;color:var(--ink2);pointer-events:none;`)}>
                              {f.label}
                            </span>
                            {f.hasErr && (
                              <>
                                <span style={css(`font-size:12.5px;color:var(--dangerInk);padding:0 6px;`)}>
                                  {f.err}
                                </span>
                              </>
                            )}
                          </label>
                        </Fragment>
                      ))}
                    </div>
                    <div style={css(`display:flex;flex-direction:column;gap:8px;`)}>
                      <span style={css(`font-size:13px;font-weight:500;color:var(--ink2);padding-left:4px;`)}>
                        {"Largeur du papier"}
                      </span>
                      <div style={css(`position:relative;display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));height:52px;border-radius:17px;background:${vm.pfWidth.bg};box-shadow:${vm.pfWidth.ring};padding:4px;`)}>
                        <span aria-hidden="true" style={css(`position:absolute;top:4px;bottom:4px;left:calc(4px + ${vm.pfWidth.i} * (100% - 8px) / 2);width:calc((100% - 8px) / 2);border-radius:13px;background:var(--raised);box-shadow:var(--shTile);opacity:${vm.pfWidth.thOp};transition:left 360ms cubic-bezier(.3,.9,.25,1), opacity 200ms ease;`)} />
                        {vm.pfWidth.opts.map((o, i63) => (
                          <Fragment key={i63}>
                            <button onClick={o.tap} aria-pressed={o.on} style={css(`position:relative;min-width:0;border-radius:13px;display:flex;align-items:center;justify-content:center;padding:0 6px;font-size:14px;font-weight:600;color:${o.color};white-space:nowrap;transition:color 200ms ease, transform 120ms ease;`)} className="posx-a3">
                              {o.label}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                    <div style={css(`display:flex;align-items:center;gap:12px;min-height:56px;padding-left:4px;`)}>
                      <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-size:14.5px;font-weight:600;`)}>
                          {"Copies par bon"}
                        </span>
                        <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                          {"Utile pour la cuisine et le bar"}
                        </span>
                      </span>
                      <div style={css(`display:flex;align-items:center;height:52px;border-radius:16px;background:var(--sunken);flex:none;`)}>
                        <button onClick={vm.pfCopDec} aria-label="Moins de copies" style={css(`width:52px;height:52px;display:grid;place-items:center;opacity:${vm.pf.decOp};`)} className="posx-a2">
                          <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                            <path d="M5 12h14" />
                          </svg>
                        </button>
                        <span style={css(`width:28px;text-align:center;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;`)}>
                          {vm.pf.copies}
                        </span>
                        <button onClick={vm.pfCopInc} aria-label="Plus de copies" style={css(`width:52px;height:52px;display:grid;place-items:center;opacity:${vm.pf.incOp};`)} className="posx-a2">
                          <svg width="16" height="16" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                            <path d="M12 5v14M5 12h14" />
                          </svg>
                        </button>
                      </div>
                    </div>
                    <button role="switch" aria-checked={vm.pf.cut} onClick={vm.pfCutTog} style={css(`display:flex;align-items:center;gap:12px;min-height:56px;padding:0 4px;text-align:left;border-radius:14px;`)}>
                      <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;`)}>
                        <span style={css(`font-size:14.5px;font-weight:600;`)}>
                          {"Coupe automatique"}
                        </span>
                        <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                          {"Massicot après chaque ticket"}
                        </span>
                      </span>
                      <span style={css(`position:relative;width:52px;height:30px;border-radius:15px;flex:none;background:${vm.pf.cutTrack};transition:background-color 220ms ease;`)}>
                        <span style={css(`position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:#FFFDFA;box-shadow:0 1px 3px rgba(20,10,0,0.28);transform:translateX(${vm.pf.cutKnob});transition:transform 280ms cubic-bezier(.3,1.35,.5,1);`)} />
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
            {vm.pf.canDel && (
              <>
                <button data-prsec="del" onClick={vm.prDel} style={css(`align-self:flex-start;height:48px;padding:0 16px 0 13px;border-radius:15px;color:var(--dangerInk);display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;`)} className="posx-a16">
                  <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M5 7h14M10 7V4.5h4V7" />
                    <path d="M6.5 7l1 13h9l1-13" />
                  </svg>
                  {"Supprimer cette imprimante"}
                </button>
              </>
            )}
          </div>
          <div data-prfoot="1" style={css(`flex:none;display:flex;align-items:center;gap:10px;padding:12px 14px 14px;box-shadow:0 -1px 0 var(--line);`)}>
            {vm.pf.normal && (
              <>
                <button onClick={vm.closePr} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);display:grid;place-items:center;font-size:15px;font-weight:600;flex:none;`)} className="posx-a0">
                  {"Annuler"}
                </button>
                <button data-prsave="1" onClick={vm.prSave} style={css(`flex:1;height:60px;border-radius:19px;background:var(--accent);color:var(--onAccent);display:flex;align-items:center;justify-content:center;gap:9px;font-size:16px;font-weight:600;white-space:nowrap;box-shadow:0 12px 26px -14px var(--accent);transition:transform 140ms ease;`)} className="posx-a14">
                  <svg width="18" height="18" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                  {vm.pf.saveLabel}
                </button>
              </>
            )}
            {vm.pf.discard && (
              <>
                <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;padding-left:8px;`)}>
                  <span style={css(`font-size:15px;font-weight:600;`)}>
                    {"Abandonner les modifications ?"}
                  </span>
                  <span style={css(`font-size:12.5px;color:var(--ink2);`)}>
                    {"Rien ne sera enregistré."}
                  </span>
                </span>
                <button onClick={vm.pfKeep} style={css(`height:60px;padding:0 18px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;flex:none;`)} className="posx-a0">
                  {"Continuer"}
                </button>
                <button onClick={vm.pfDiscard} style={css(`height:60px;padding:0 20px;border-radius:19px;background:var(--dangerSoft);color:var(--dangerInk);font-size:15px;font-weight:600;flex:none;`)} className="posx-a0">
                  {"Abandonner"}
                </button>
              </>
            )}
          </div>
        </aside>
      </div>
      <div role="status" style={css(`position:absolute;top:78px;left:${vm.toastLeft};z-index:80;transform:translate(-50%, ${vm.toastY});opacity:${vm.toastOp};pointer-events:${vm.toastPE};transition:transform 340ms cubic-bezier(.2,.9,.25,1), opacity 220ms ease;display:flex;align-items:center;gap:12px;background:var(--dock);color:var(--dockInk);border-radius:18px;padding:0 ${vm.toastPadR}px 0 14px;height:54px;box-shadow:0 20px 44px -18px rgba(20,12,6,0.55);white-space:nowrap;`)}>
        <span style={css(`width:24px;height:24px;border-radius:50%;background:${vm.toastDot};display:grid;place-items:center;flex:none;`)}>
          <svg width="14" height="14" viewBox="0 0 24 24" style={css(`fill:none;stroke:var(--dock);stroke-width:3;stroke-linecap:round;stroke-linejoin:round;`)}>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <span style={css(`font-size:14px;font-weight:500;`)}>
          {vm.toastMsg}
        </span>
        {vm.toastHasAction && (
          <>
            <button onClick={vm.toastAction} style={css(`height:40px;padding:0 15px;border-radius:12px;background:var(--dockKey);color:var(--dockInk);font-size:13.5px;font-weight:600;`)} className="posx-a1">
              {vm.toastActionLabel}
            </button>
          </>
        )}
      </div>
      {vm.nwNoteVis && (
        <>
          <div ref={vm.nwNoteRef} role="status" aria-live="polite" style={css(`position:absolute;top:80px;right:24px;z-index:79;width:390px;border-radius:22px;background:var(--raised);box-shadow:var(--shSheet);padding:14px 10px 12px 14px;display:flex;gap:12px;align-items:flex-start;`)}>
            <span style={css(`width:34px;height:34px;border-radius:11px;flex:none;background:${vm.nwNoteBg};color:${vm.nwNoteColor};display:grid;place-items:center;`)}>
              <svg width="17" height="17" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`)}>
                <path d={vm.nwNoteIcon} />
              </svg>
            </span>
            <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-top:2px;`)}>
              <span style={css(`font-size:14.5px;font-weight:600;color:${vm.nwNoteColor};`)}>
                {vm.nwNoteTitle}
              </span>
              <span style={css(`font-size:13px;line-height:1.45;color:var(--ink);text-wrap:pretty;`)}>
                {vm.nwNoteMsg}
              </span>
              <span style={css(`display:flex;gap:6px;padding-top:4px;`)}>
                {vm.nwNoteActs.map((a, i64) => (
                  <Fragment key={i64}>
                    <button onClick={a.tap} style={css(`height:42px;padding:0 14px;border-radius:13px;background:var(--sunken);font-size:13px;font-weight:600;display:flex;align-items:center;`)} className="posx-a1">
                      {a.label}
                    </button>
                  </Fragment>
                ))}
              </span>
            </span>
            <button onClick={vm.nwNoteClose} aria-label="Fermer la notification" style={css(`width:40px;height:40px;border-radius:13px;display:grid;place-items:center;flex:none;color:var(--ink2);`)} className="posx-a7">
              <svg width="15" height="15" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;`)}>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </>
      )}
      <div style={css(`position:absolute;inset:0;z-index:85;pointer-events:${vm.nwBlockPE};visibility:${vm.nwBlockVis};`)}>
        <div onClick={vm.nwbk.secTap} style={css(`position:absolute;inset:0;background:var(--scrim);opacity:${vm.nwBlockScrim};transition:opacity 260ms ease;`)} />
        <div ref={vm.nwBlockRef} role="alertdialog" aria-label={vm.nwbk.title} style={css(`position:absolute;left:50%;top:50%;width:580px;margin-left:-290px;transform:translateY(-50%);border-radius:28px;background:var(--surface);box-shadow:var(--shSheet);padding:26px 26px 20px;display:flex;flex-direction:column;gap:16px;`)}>
          <div style={css(`display:flex;gap:16px;align-items:flex-start;`)}>
            <span style={css(`width:48px;height:48px;border-radius:15px;flex:none;background:${vm.nwbk.iBg};color:${vm.nwbk.kColor};display:grid;place-items:center;`)}>
              <svg width="22" height="22" viewBox="0 0 24 24" style={css(`fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;`)}>
                <path d={vm.nwbk.icon} />
              </svg>
            </span>
            <span style={css(`flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;`)}>
              <span style={css(`font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:${vm.nwbk.kColor};`)}>
                {vm.nwbk.kicker}
              </span>
              <span style={css(`font-family:'Newsreader',serif;font-size:29px;line-height:1.1;letter-spacing:-0.015em;`)}>
                {vm.nwbk.title}
              </span>
              <span style={css(`font-size:14px;line-height:1.5;color:var(--ink2);text-wrap:pretty;`)}>
                {vm.nwbk.body}
              </span>
            </span>
          </div>
          {vm.nwbk.hasReasons && (
            <>
              <div data-qrr="1" style={css(`display:flex;flex-wrap:wrap;gap:8px;`)}>
                {vm.nwbk.reasons.map((r, i65) => (
                  <Fragment key={i65}>
                    <button onClick={r.tap} aria-pressed={r.on} style={css(`height:48px;padding:0 16px 0 13px;border-radius:24px;background:${r.bg};color:${r.color};box-shadow:${r.ring};display:flex;align-items:center;gap:7px;font-size:14px;font-weight:500;white-space:nowrap;transition:background-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 120ms ease;`)} className="posx-a1">
                      <span style={css(`width:${r.ckW};height:16px;overflow:hidden;display:flex;align-items:center;transition:width 220ms cubic-bezier(.3,.9,.25,1);`)}>
                        <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;`)}>
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      </span>
                      {r.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              <input data-qrnote="1" value={vm.nwbk.note} onChange={vm.nwbk.noteChange} placeholder={vm.nwbk.notePh} aria-label="Précision sur le motif" style={css(`width:100%;height:56px;border-radius:17px;background:var(--sunken);box-shadow:${vm.nwbk.noteRing};padding:0 16px;font-size:15px;font-weight:500;transition:box-shadow 180ms ease;`)} className="posx-f15" />
            </>
          )}
          <div style={css(`display:flex;gap:10px;align-items:flex-start;padding:13px 15px;border-radius:17px;background:var(--okSoft);color:var(--ok);font-size:13px;line-height:1.45;`)}>
            <svg width="16" height="16" viewBox="0 0 24 24" style={css(`flex:none;margin-top:1px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;`)}>
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={css(`color:var(--ink);text-wrap:pretty;`)}>
              {vm.nwbk.kept}
            </span>
          </div>
          <div style={css(`display:flex;gap:10px;`)}>
            {vm.nwbk.hasSec && (
              <>
                <button onClick={vm.nwbk.secTap} style={css(`height:60px;padding:0 24px;border-radius:19px;background:var(--sunken);font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="posx-a0">
                  {vm.nwbk.sec}
                </button>
              </>
            )}
            <button onClick={vm.nwbk.priTap} style={css(`flex:1;height:60px;border-radius:19px;background:var(--ink);color:var(--canvas);font-size:15.5px;font-weight:600;display:flex;align-items:center;justify-content:center;`)} className="posx-a14">
              {vm.nwbk.pri}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
