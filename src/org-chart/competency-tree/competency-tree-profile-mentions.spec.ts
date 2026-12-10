/**
 * Menciones del perfil (herramientas MC1 y skills de la hoja de vida) y el
 * léxico de herramientas → conceptos (10-dic-2026, léxico 2026-12-10.2).
 */
import {
  buildProfileMentions,
  describeMentionSources,
  rankProfileMentions,
} from './competency-tree-profile-mentions';
import { parseSkillQuery } from './competency-tree-skill-search';

/** Una persona por herramienta, para ver qué menciones encuentra cada consulta. */
const TOOLS = [
  'ChatGPT',
  'GitHub Copilot',
  'Google Gemini',
  'Midjourney',
  'Modelos de IA',
  'GPT-4',
  'Leonardo AI',
  'Prompting avanzado',
  'ElevenLabs',
  'Power BI',
  'Tableau',
  'Looker Studio',
  'Excel',
  'Excel avanzado',
  'Microsoft Office',
  'World Office',
  'Google Sheets',
  'React',
  'Angular',
  'NestJS',
  'Node.js',
  'Adobe Premiere Pro',
  'After Effects',
  'Customer fidelization and after-sales care',
  'Zoho CRM',
  'HubSpot',
  'Moodle',
  'Excelente atención al cliente',
];

const MENTIONS = buildProfileMentions(
  TOOLS.map((tool, i) => ({ personId: String(i + 1), tool })),
  [],
  new Set(TOOLS.map((_, i) => String(i + 1))),
);

const found = (q: string) =>
  rankProfileMentions(MENTIONS, parseSkillQuery(q))
    .map((item) => item.mention.label)
    .sort();

describe('menciones del perfil', () => {
  describe('construcción', () => {
    it('unifica por texto normalizado y guarda las fuentes por persona', () => {
      const mentions = buildProfileMentions(
        [
          { personId: '1', tool: 'Moodle' },
          { personId: '2', tool: 'moodle ' },
        ],
        [
          { personId: '2', name: 'Moodle', originalName: 'plataforma Moodle' },
          { personId: '3', name: 'MOODLE', originalName: null },
        ],
        new Set(['1', '2', '3']),
      );
      expect(mentions).toHaveLength(1);
      const [moodle] = mentions;
      expect(moodle.key).toBe('mencion|moodle');
      expect(moodle.label).toBe('Moodle');
      expect([...moodle.people.keys()].sort()).toEqual(['1', '2', '3']);
      expect([...moodle.people.get('2')!].sort()).toEqual(['cv', 'tool']);
      expect(describeMentionSources(moodle.people.get('2')!)).toBe(
        'Herramienta del perfil y Hoja de vida',
      );
    });

    it('descarta personas fuera del universo y textos vacíos o enormes', () => {
      const mentions = buildProfileMentions(
        [
          { personId: '1', tool: 'Excel' },
          { personId: '9', tool: 'Python' },
          { personId: '1', tool: ' ' },
          { personId: '1', tool: 'x'.repeat(200) },
        ],
        [
          {
            personId: '9',
            name: 'Inteligencia Artificial',
            originalName: null,
          },
        ],
        new Set(['1']),
      );
      expect(mentions.map((m) => m.label)).toEqual(['Excel']);
    });

    it('busca también por el nombre original de la hoja de vida', () => {
      const mentions = buildProfileMentions(
        [],
        [
          {
            personId: '1',
            name: 'Adobe Illustrator',
            originalName: 'Illustrator',
          },
        ],
        new Set(['1']),
      );
      const hits = rankProfileMentions(
        mentions,
        parseSkillQuery('illustrator'),
      );
      expect(hits.map((h) => h.mention.label)).toEqual(['Adobe Illustrator']);
    });
  });

  describe('consultas sobre herramientas reales', () => {
    it('«IA» encuentra las herramientas de IA, no las demás', () => {
      expect(found('IA')).toEqual(
        [
          'ChatGPT',
          'ElevenLabs',
          'GitHub Copilot',
          'Google Gemini',
          'GPT-4',
          'Leonardo AI',
          'Midjourney',
          'Modelos de IA',
          'Prompting avanzado',
        ].sort(),
      );
    });

    it('«inteligencia artificial» y lo que se está escribiendo encuentran lo mismo', () => {
      const ia = found('IA');
      expect(found('inteligencia artificial')).toEqual(ia);
      expect(found('inteligencia art')).toEqual(ia);
    });

    it('el léxico es de un solo sentido: una herramienta no busca el concepto', () => {
      expect(found('ChatGPT')).toEqual(['ChatGPT']);
      expect(found('Power BI')).toEqual(['Power BI']);
    });

    it('«BI» y «datos» encuentran las herramientas de tableros', () => {
      expect(found('BI')).toEqual(['Looker Studio', 'Power BI', 'Tableau']);
      expect(found('business intelligence')).toEqual(found('BI'));
      expect(found('datos')).toEqual(['Looker Studio', 'Power BI', 'Tableau']);
    });

    it('ofimática: Excel, Office y hojas de cálculo; no «World Office» ni «excelente»', () => {
      expect(found('ofimática')).toEqual([
        'Excel',
        'Excel avanzado',
        'Google Sheets',
        'Microsoft Office',
      ]);
      expect(found('hojas de cálculo')).toEqual([
        'Excel',
        'Excel avanzado',
        'Google Sheets',
      ]);
      expect(found('excel')).toEqual(['Excel', 'Excel avanzado']);
    });

    it('frontend y backend encuentran sus frameworks', () => {
      expect(found('frontend')).toEqual(['Angular', 'React']);
      expect(found('backend')).toEqual(['NestJS', 'Node.js']);
      expect(found('programación')).toEqual([]);
    });

    it('audiovisual encuentra editores de video, no «after-sales»', () => {
      expect(found('audiovisual')).toEqual([
        'Adobe Premiere Pro',
        'After Effects',
      ]);
    });

    it('CRM encuentra sus herramientas', () => {
      expect(found('CRM')).toEqual(['HubSpot', 'Zoho CRM']);
    });

    it('solo palabras completas: lo escrito a medias no encuentra menciones', () => {
      expect(found('reac')).toEqual([]);
      expect(found('mood')).toEqual([]);
      expect(found('exce')).toEqual([]);
    });

    it('«Canva» no es «Canvas LMS»', () => {
      const mentions = buildProfileMentions(
        [
          { personId: '1', tool: 'Canva' },
          { personId: '2', tool: 'Canvas LMS' },
        ],
        [],
        new Set(['1', '2']),
      );
      const labels = (q: string) =>
        rankProfileMentions(mentions, parseSkillQuery(q)).map(
          (m) => m.mention.label,
        );
      expect(labels('Canva')).toEqual(['Canva']);
      expect(labels('Canvas')).toEqual(['Canvas LMS']);
      expect(labels('LMS')).toEqual(['Canvas LMS']);
    });

    it('«programación» no trae «software contable», pero «software» sí', () => {
      const mentions = buildProfileMentions(
        [
          { personId: '1', tool: 'Software contable' },
          { personId: '2', tool: 'Python' },
          { personId: '3', tool: 'Programación de software' },
        ],
        [],
        new Set(['1', '2', '3']),
      );
      const labels = (q: string) =>
        rankProfileMentions(mentions, parseSkillQuery(q))
          .map((m) => m.mention.label)
          .sort();
      expect(labels('programación')).toEqual([
        'Programación de software',
        'Python',
      ]);
      expect(labels('software')).toEqual([
        'Programación de software',
        'Software contable',
      ]);
    });

    it('sin términos no hay menciones', () => {
      expect(found('')).toEqual([]);
      expect(found('de la')).toEqual([]);
    });
  });
});
