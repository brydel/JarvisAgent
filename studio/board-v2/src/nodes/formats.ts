/** Les nouveaux gabarits ne changent ni les dimensions enregistrées ni le repli des anciens Boards. */
export const FORMATS = {
  note: [336, 222], texte: [336, 222], lien: [316, 182], image: [332, 192], capture: [332, 192],
  mission: [370, 224], agents: [308, 224], dossier: [312, 132], tache: [332, 186],
  pdf: [298, 178], document: [300, 152], audio: [352, 154], video: [310, 164],
} satisfies Record<string, [number, number]>;

export function dimensions(type: keyof typeof FORMATS) {
  const [largeur, hauteur] = FORMATS[type];
  return { largeur, hauteur };
}
