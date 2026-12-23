export type BudgetFormat = 'fotos' | 'videos';
export type BudgetServiceType = 'eventos' | 'ensaios';

export const CATEGORIAS_EVENTOS = [
  'Aniversário',
  'Aniversário Infantil',
  'Aniversário 15 Anos',
  'Outros Eventos',
  'Batizado',
  'Casamento',
];

export const CATEGORIAS_ENSAIOS = [
  'Pré-Wedding',
  '15 Anos',
  'Infantil',
  'Família',
  'Gestante',
  'Individual / Casal',
  'Outros Ensaios',
  'Newborn',
];

export const TABELA_EVENTOS_PADRAO = [
  { tempo: 1.0, label: '1h00', valor: 308 },
  { tempo: 1.5, label: '1h30', valor: 459 },
  { tempo: 2.0, label: '2h00', valor: 612 },
  { tempo: 2.5, label: '2h30', valor: 764 },
  { tempo: 3.0, label: '3h00', valor: 914 },
  { tempo: 3.5, label: '3h30', valor: 1067 },
  { tempo: 4.0, label: '4h00', valor: 1216 },
  { tempo: 4.5, label: '4h30', valor: 1368 },
  { tempo: 5.0, label: '5h00', valor: 1564 },
  { tempo: 5.5, label: '5h30', valor: 1769 },
  { tempo: 6.0, label: '6h00', valor: 2018 },
  { tempo: 6.5, label: '6h30', valor: 2267 },
  { tempo: 7.0, label: '7h00', valor: 2568 },
  { tempo: 7.5, label: '7h30', valor: 2874 },
  { tempo: 8.0, label: '8h00', valor: 3219 },
];

export const TABELA_CASAMENTO = [
  { tempo: 1.0, label: '1h00', valor: 358 },
  { tempo: 1.5, label: '1h30', valor: 534 },
  { tempo: 2.0, label: '2h00', valor: 712 },
  { tempo: 2.5, label: '2h30', valor: 889 },
  { tempo: 3.0, label: '3h00', valor: 1064 },
  { tempo: 3.5, label: '3h30', valor: 1238 },
  { tempo: 4.0, label: '4h00', valor: 1416 },
  { tempo: 4.5, label: '4h30', valor: 1589 },
  { tempo: 5.0, label: '5h00', valor: 1814 },
  { tempo: 5.5, label: '5h30', valor: 2038 },
  { tempo: 6.0, label: '6h00', valor: 2317 },
  { tempo: 6.5, label: '6h30', valor: 2589 },
  { tempo: 7.0, label: '7h00', valor: 2918 },
  { tempo: 7.5, label: '7h30', valor: 3242 },
  { tempo: 8.0, label: '8h00', valor: 3619 },
];

export const TABELA_BATIZADO = [
  { titulo: 'Sem exclusividade', valor: 308 },
  { titulo: 'Com exclusividade', valor: 614 },
];

export const TABELA_ENSAIOS = [
  { tempo: 1.0, label: '01h00', valor: 408, fotos: 15, looks: 2 },
  { tempo: 2.5, label: '02h30', valor: 834, fotos: 35, looks: 4 },
  { tempo: 3.5, label: '03h30', valor: 1087, fotos: 50, looks: 5 },
  { tempo: 4.5, label: '04h30', valor: 1438, fotos: 70, looks: 6 },
];

export const TABELA_NEWBORN = [
  { titulo: 'Pacote 1', valor: 498, digitais: 15, impressas: 5, extra: '' },
  { titulo: 'Pacote 2', valor: 698, digitais: 20, impressas: 10, extra: '' },
  { titulo: 'Pacote 3', valor: 864, digitais: 25, impressas: 15, extra: '' },
  { titulo: 'Pacote 4', valor: 1268, digitais: 30, impressas: 15, extra: '1 quadro de madeira e vidro (29,7x42 cm)' },
];
