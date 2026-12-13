import { describe, expect, it } from "vitest";
import { memesGuides, positions, projection } from "./glissement";

const origine = { x: 100, y: 120, largeur: 360, hauteur: 200 };
const voisine = { x: 600, y: 120, largeur: 160, hauteur: 100 };

describe("glissement du Board", () => {
  it("accroche les bords à six pixels écran, indépendamment du zoom", () => {
    for (const zoom of [.5, 1, 2]) {
      const point = { x: 140 + 6 / zoom, y: -6 / zoom };
      const a = projection(origine, point, [voisine], zoom, false);
      expect(a).toMatchObject({ x: 140, y: 0 });
      expect(a.guides).toContainEqual(expect.objectContaining({ axe: "x", position: voisine.x }));
      expect(projection(origine, { x: point.x + .1, y: point.y - .1 }, [voisine], zoom, false).guides).toEqual([]);
    }
  });

  it("Alt libère les deux axes et restitue les guides sans déplacer à nouveau le pointeur", () => {
    const point = { x: 137.25, y: -.5 };
    const avant = projection(origine, point, [voisine], 1, false);
    expect(avant).toMatchObject({ x: 140, y: 0 });
    expect(projection(origine, point, [voisine], 1, true)).toEqual({ ...point, guides: [] });
    expect(projection(origine, point, [voisine], 1, false)).toEqual(avant);
    expect(projection(origine, point, [], 1, false)).toEqual({ ...point, guides: [] });
  });

  it("le cadre, son contenu et les autres cartes gardent leurs écarts et leur dernière position au dépôt", () => {
    const departs = new Map([
      ["cadre", { x: 100, y: 120 }], ["interieur", { x: 146.25, y: 192.75 }], ["carte", { x: 349.5, y: 222 }],
    ]);
    const delta = projection(origine, { x: .25, y: -.125 }, [], 2, false);
    const apercu = positions(departs, delta, true);
    const fin = positions(departs, delta, false);
    expect(fin).toEqual(apercu.map(c => ({ ...c, dragging: false })));
    expect(fin.map(c => c.position)).toEqual([
      { x: 100.25, y: 119.875 }, { x: 146.5, y: 192.625 }, { x: 349.75, y: 221.875 },
    ]);
    expect(departs.get("interieur")).toEqual({ x: 146.25, y: 192.75 });
  });

  it("un retour à l'origine ne provoque aucun déplacement même près d'une autre carte", () => {
    const proche = { ...voisine, x: 461, y: 121 };
    expect(projection(origine, { x: 0, y: 1e-12 }, [proche], 1, false)).toEqual({ x: 0, y: 0, guides: [] });
  });

  it("conserve un décalage exact du contenu du cadre à 90 % de zoom", () => {
    const departs = new Map([["cadre", { x: 260, y: 220 }], ["note", { x: 320, y: 300 }]]);
    const delta = projection(origine, { x: 110 / .9, y: 74 / .9 }, [], .9, false);
    const [cadre, note] = positions(departs, delta, false);
    expect(note!.position).toEqual({ x: 320 + cadre!.position.x - 260, y: 300 + cadre!.position.y - 220 });
  });

  it("les lignes sont stables tant que l'accroche et leurs extrémités restent identiques", () => {
    const a = projection(origine, { x: 136, y: 0 }, [voisine], 1, false);
    const b = projection(origine, { x: 138, y: 0 }, [voisine], 1, false);
    expect(memesGuides(a.guides, b.guides)).toBe(true);
    expect(memesGuides(a.guides, [])).toBe(false);
    expect(memesGuides(a.guides, a.guides.map(g => ({ ...g, fin: g.fin + 1 })))).toBe(false);
  });
});
