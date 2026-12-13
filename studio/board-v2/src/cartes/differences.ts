type Segment = { type: "egal" | "ajout" | "retrait"; texte: string };

// La recherche de Myers explore une diagonale par écart possible entre les deux indices.
// Ces limites bornent à la fois la recherche et le nombre de fragments à afficher.
const MAX_EDITS = 128;
const MAX_COMPARAISONS = 250_000;

interface Passage {
  x: number;
  y: number;
  longueur: number;
  precedent: Passage | null;
}

/** Cherche les passages communs entre deux retouches, une fois les extrémités identiques écartées. */
function passages(a: string[], b: string[], debut: number, finA: number, finB: number): Passage[] {
  if (debut === finA || debut === finB || Math.abs(finA - finB) > MAX_EDITS) return [];
  type Chemin = { x: number; dernier: Passage | null };
  let front = new Map<number, Chemin>([[0, { x: debut, dernier: null }]]);
  let budget = MAX_COMPARAISONS;

  for (let distance = 1; distance <= MAX_EDITS; distance++) {
    const suivant = new Map<number, Chemin>();
    for (let k = -distance; k <= distance; k += 2) {
      // Sur la diagonale k = x − y, seul le chemin le plus avancé est utile.
      const ajout = front.get(k + 1);
      const retrait = front.get(k - 1);
      const retirer = retrait && (!ajout || retrait.x >= ajout.x);
      const chemin = retirer ? retrait : ajout;
      if (!chemin) continue;
      let x = chemin.x + (retirer ? 1 : 0);
      let y = x - k;
      if (x > finA || y > finB) continue;
      const depart = x;
      while (x < finA && y < finB) {
        if (--budget < 0) return [];
        if (a[x] !== b[y]) break;
        x++;
        y++;
      }

      // Les chemins partagent leur historique, sans matrice de taille a.length × b.length.
      const dernier = x === depart ? chemin.dernier :
        { x: depart, y: depart - k, longueur: x - depart, precedent: chemin.dernier };
      if (x === finA && y === finB) {
        const resultat: Passage[] = [];
        for (let p = dernier; p; p = p.precedent) resultat.push(p);
        return resultat.reverse();
      }
      suivant.set(k, { x, dernier });
    }
    front = suivant;
  }
  return [];
}

/** Restitue les deux textes à l'identique en ignorant respectivement les ajouts ou les retraits. */
export function comparerTextes(avant: string, apres: string): Segment[] {
  if (avant === apres) return avant ? [{ type: "egal", texte: avant }] : [];
  if (!avant) return [{ type: "ajout", texte: apres }];
  if (!apres) return [{ type: "retrait", texte: avant }];

  // Garder espaces, ponctuation et graphèmes composés, sans normaliser les textes originaux.
  const mots = new Intl.Segmenter("fr", { granularity: "word" });
  const a = Array.from(mots.segment(avant), s => s.segment);
  const b = Array.from(mots.segment(apres), s => s.segment);
  let debut = 0, finA = a.length, finB = b.length;
  while (debut < finA && debut < finB && a[debut] === b[debut]) debut++;
  while (finA > debut && finB > debut && a[finA - 1] === b[finB - 1]) {
    finA--;
    finB--;
  }

  const resultat: Segment[] = [];
  function ajouter(type: Segment["type"], texte: string) {
    if (!texte) return;
    const dernier = resultat.at(-1);
    if (dernier?.type === type) dernier.texte += texte;
    else resultat.push({ type, texte });
  }

  let x = debut, y = debut;
  function modification(jusqueA: number, jusqueB: number) {
    ajouter("retrait", a.slice(x, jusqueA).join(""));
    ajouter("ajout", b.slice(y, jusqueB).join(""));
  }

  ajouter("egal", a.slice(0, debut).join(""));
  for (const p of passages(a, b, debut, finA, finB)) {
    const texte = a.slice(p.x, p.x + p.longueur).join("");
    if (!texte.trim()) continue; // Un espace seul ne fragmente pas une expression remplacée.
    modification(p.x, p.y);
    ajouter("egal", texte);
    x = p.x + p.longueur;
    y = p.y + p.longueur;
  }
  // Si le budget est épuisé, seul le milieu est remplacé en bloc.
  modification(finA, finB);
  ajouter("egal", a.slice(finA).join(""));
  return resultat;
}
