/**
 * Conjunto de referencia del buscador de skills (QA).
 *
 * Catálogo sintético con la forma real de MC1: código en inglés, nombre libre
 * en español y especialidades/dominios del catálogo real (etiquetas leídas de
 * `FIELD_BY_CODE` / `SPECIALTY_BY_CODE`). Las consultas son las que usará el
 * director: «IA», «desarrollo», «diseño», «diseño ux/ui», «educación».
 *
 * Si cambia el léxico o los pesos, estas pruebas dicen qué resultados cambian.
 */
import { SPECIALTY_BY_CODE } from '../../mc-pipeline/catalog/specialties-visual-education';
import { FIELD_BY_CODE } from './competency-tree-search.rules';
import { SKILL_LEXICON } from './competency-tree-skill-lexicon';
import {
  describeSkillQuery,
  indexSkillDocument,
  parseSkillQuery,
  scoreSkillDocument,
  type SkillTermMatch,
} from './competency-tree-skill-search';

type Fixture = {
  domain: string;
  specialty: string;
  code: string;
  name: string;
  count: number;
};

const CATALOG: Fixture[] = [
  {
    domain: 'SOFTWARE_ENGINEERING',
    specialty: 'FRONTEND_ENGINEERING',
    code: 'react_frontend_development',
    name: 'Desarrollo de interfaces con React',
    count: 6,
  },
  {
    domain: 'SOFTWARE_ENGINEERING',
    specialty: 'FRONTEND_ENGINEERING',
    code: 'typescript',
    name: 'TypeScript',
    count: 5,
  },
  {
    domain: 'SOFTWARE_ENGINEERING',
    specialty: 'BACKEND_ENGINEERING',
    code: 'rest_api_design',
    name: 'Diseño de APIs REST',
    count: 3,
  },
  {
    domain: 'SOFTWARE_ENGINEERING',
    specialty: 'BACKEND_ENGINEERING',
    code: 'nestjs',
    name: 'NestJS',
    count: 4,
  },
  {
    domain: 'SOFTWARE_ENGINEERING',
    specialty: 'BACKEND_ENGINEERING',
    code: 'ai_agents_integration',
    name: 'Integración de agentes conversacionales',
    count: 2,
  },
  {
    domain: 'DATA_ANALYTICS',
    specialty: 'PREDICTIVE_ANALYTICS',
    code: 'machine_learning_models',
    name: 'Modelos de machine learning',
    count: 2,
  },
  {
    domain: 'DATA_ANALYTICS',
    specialty: 'BUSINESS_INTELLIGENCE',
    code: 'power_bi_dashboards',
    name: 'Tableros en Power BI',
    count: 7,
  },
  {
    domain: 'VISUAL_DESIGN',
    specialty: 'UX_PRODUCT_DESIGN',
    code: 'user_research',
    name: 'Investigación con usuarios',
    count: 3,
  },
  {
    domain: 'VISUAL_DESIGN',
    specialty: 'UX_PRODUCT_DESIGN',
    code: 'ux_ui_prototyping',
    name: 'Prototipado de interfaces UX/UI',
    count: 2,
  },
  {
    domain: 'VISUAL_DESIGN',
    specialty: 'GRAPHIC_DESIGN',
    code: 'graphic_pieces',
    name: 'Diseño de piezas gráficas',
    count: 8,
  },
  {
    domain: 'EDUCATION',
    specialty: 'INSTRUCTIONAL_DESIGN',
    code: 'generative_ai_learning_content',
    name: 'Contenidos de aprendizaje con IA generativa',
    count: 4,
  },
  {
    domain: 'EDUCATION',
    specialty: 'INSTRUCTIONAL_DESIGN',
    code: 'virtual_course_design',
    name: 'Diseño de cursos virtuales',
    count: 5,
  },
  {
    domain: 'EDUCATION',
    specialty: 'TEACHING_FACILITATION',
    code: 'training_sessions',
    name: 'Facilitación de sesiones formativas',
    count: 6,
  },
  {
    domain: 'EDUCATION',
    specialty: 'ACADEMIC_MANAGEMENT',
    code: 'academic_quality',
    name: 'Aseguramiento de la calidad académica',
    count: 9,
  },
  {
    domain: 'PEOPLE_HR',
    specialty: 'WORKFORCE_ADMINISTRATION',
    code: 'talent_development',
    name: 'Desarrollo profesional del talento',
    count: 3,
  },
  {
    domain: 'PEOPLE_HR',
    specialty: 'WORKFORCE_ADMINISTRATION',
    code: 'employee_wellbeing',
    name: 'Programas de bienestar laboral',
    count: 4,
  },
  {
    domain: 'COMMUNICATIONS',
    specialty: 'DIGITAL_COMMUNICATIONS',
    code: 'social_media_management',
    name: 'Gestión de redes sociales',
    count: 5,
  },
  {
    domain: 'CUSTOMER_SUCCESS',
    specialty: 'CUSTOMER_SERVICE_SUPPORT',
    code: 'customer_experience',
    name: 'Gestión de la experiencia del cliente',
    count: 6,
  },
  {
    domain: 'FINANCE_ADMIN',
    specialty: 'ACCOUNTING_OPERATIONS',
    code: 'financial_reporting',
    name: 'Elaboración de informes financieros',
    count: 5,
  },
  {
    domain: 'AUDIOVISUAL_PRODUCTION',
    specialty: 'VIDEO_POST_PRODUCTION',
    code: 'video_editing',
    name: 'Edición de video',
    count: 4,
  },
  // Formas observadas en el catálogo real (calibración del 7-dic-2026).
  {
    domain: 'EDUCATION',
    specialty: 'TEACHING_FACILITATION',
    code: 'ict_classroom_integration',
    name: 'Integración de TIC en el aula',
    count: 1,
  },
  {
    domain: 'EDUCATION',
    specialty: 'TEACHING_FACILITATION',
    code: 'active_learning_methodologies',
    name: 'Metodologías activas e innovación pedagógica',
    count: 2,
  },
  {
    domain: 'PROJECT_PROGRAM_MGMT',
    specialty: 'PROJECT_MANAGEMENT',
    code: 'it_project_management',
    name: 'Gestión y formulación de proyectos tecnológicos',
    count: 2,
  },
  // Siglas (10-dic-2026): una sigla que no está en el léxico y una frase cuyas
  // iniciales forman «IA» sin serlo.
  {
    domain: 'EDUCATION',
    specialty: 'ACADEMIC_MANAGEMENT',
    code: 'quality_management_system',
    name: 'Implementación del SGC institucional',
    count: 1,
  },
  {
    domain: 'EDUCATION',
    specialty: 'ACADEMIC_MANAGEMENT',
    code: 'applied_research',
    name: 'Investigación aplicada en el aula',
    count: 1,
  },
];

const DOCS = CATALOG.map((item) => {
  const domain = FIELD_BY_CODE.get(item.domain);
  const specialty = SPECIALTY_BY_CODE.get(item.specialty);
  if (!domain || specialty?.parentField !== item.domain) {
    throw new Error(`Fixture fuera del catálogo MC1: ${item.code}`);
  }
  return {
    item,
    doc: indexSkillDocument({
      label: item.name,
      names: [item.name],
      skillCode: item.code,
      specialty: { code: specialty.code, label: specialty.name },
      domain: { code: domain.code, label: domain.name },
    }),
  };
});

/** Igual que el servicio: puntuación, después personas. */
function search(q: string) {
  const query = parseSkillQuery(q);
  return DOCS.map(({ item, doc }) => ({
    item,
    result: scoreSkillDocument(doc, query),
  }))
    .filter(
      (
        hit,
      ): hit is {
        item: Fixture;
        result: { score: number; matches: SkillTermMatch[] };
      } => hit.result !== null,
    )
    .sort(
      (left, right) =>
        right.result.score - left.result.score ||
        right.item.count - left.item.count,
    );
}

const codes = (q: string) => search(q).map((hit) => hit.item.code);
const matchOf = (q: string, code: string) =>
  search(q).find((hit) => hit.item.code === code)?.result.matches;

describe('buscador de skills · conjunto de referencia', () => {
  describe('IA', () => {
    it('encuentra lo escrito, el código en inglés y lo relacionado, en ese orden', () => {
      const result = codes('IA');
      expect(result[0]).toBe('generative_ai_learning_content');
      expect(result).toEqual(
        expect.arrayContaining([
          'ai_agents_integration',
          'machine_learning_models',
        ]),
      );
      expect(result).toHaveLength(3);
    });

    it('no encuentra «IA» dentro de otras palabras', () => {
      const result = codes('ia');
      for (const noise of [
        'social_media_management',
        'customer_experience',
        'financial_reporting',
        'academic_quality',
      ]) {
        expect(result).not.toContain(noise);
      }
    });

    it('explica por qué coincide cada sugerencia', () => {
      expect(matchOf('IA', 'generative_ai_learning_content')).toEqual([
        { term: 'ia', field: 'skill', via: null },
      ]);
      expect(matchOf('IA', 'ai_agents_integration')).toEqual([
        { term: 'ia', field: 'skillCode', via: 'AI' },
      ]);
      expect(matchOf('IA', 'machine_learning_models')).toEqual([
        { term: 'ia', field: 'skill', via: 'machine learning' },
      ]);
    });

    it('«AI» e «inteligencia artificial» encuentran lo mismo', () => {
      const ia = [...codes('IA')].sort();
      expect([...codes('AI')].sort()).toEqual(ia);
      expect([...codes('inteligencia artificial')].sort()).toEqual(ia);
    });
  });

  describe('desarrollo', () => {
    it('primero lo que dice «desarrollo»; después el software por su especialidad o dominio', () => {
      const result = codes('desarrollo');
      expect(result.slice(0, 2).sort()).toEqual(
        ['react_frontend_development', 'talent_development'].sort(),
      );
      expect(result).toEqual(
        expect.arrayContaining(['typescript', 'nestjs', 'rest_api_design']),
      );
      expect(result).not.toContain('video_editing');
      expect(result).not.toContain('graphic_pieces');
    });

    it('«programación» encuentra el software sin decir «desarrollo»', () => {
      const result = codes('programación');
      expect(result).toEqual(expect.arrayContaining(['typescript', 'nestjs']));
      expect(result).not.toContain('talent_development');
    });
  });

  describe('diseño', () => {
    it('reúne diseño visual, UX, instruccional y de APIs', () => {
      expect(codes('diseño')).toEqual(
        expect.arrayContaining([
          'graphic_pieces',
          'rest_api_design',
          'virtual_course_design',
          'ux_ui_prototyping',
          'user_research',
        ]),
      );
    });

    it('«diseño ux/ui»: primero lo que lo dice en el nombre, después su especialidad', () => {
      const result = codes('diseño ux/ui');
      expect(result).toEqual(['ux_ui_prototyping', 'user_research']);
      expect(matchOf('diseño ux/ui', 'user_research')).toEqual([
        { term: 'diseno', field: 'specialty', via: null },
        { term: 'ux/ui', field: 'specialty', via: null },
      ]);
    });

    it('«experiencia de usuario» se reconoce como frase del léxico (UX)', () => {
      expect(codes('experiencia de usuario')).toEqual(
        expect.arrayContaining(['ux_ui_prototyping', 'user_research']),
      );
      expect(codes('experiencia de usuario')).not.toContain(
        'customer_experience',
      );
    });

    it('plural y sin tildes', () => {
      expect(codes('diseños')).toContain('graphic_pieces');
      expect(codes('EDICION')).toEqual(['video_editing']);
    });
  });

  describe('educación', () => {
    it('trae todo el dominio Educación y nada de software', () => {
      const result = codes('educación');
      expect(result).toEqual(
        expect.arrayContaining([
          'generative_ai_learning_content',
          'virtual_course_design',
          'training_sessions',
          'academic_quality',
        ]),
      );
      expect(result).not.toContain('nestjs');
    });

    it('«docencia» encuentra la especialidad de docencia y facilitación', () => {
      expect(codes('docencia')[0]).toBe('training_sessions');
    });
  });

  describe('calibración con el catálogo real', () => {
    it('«pedagogía» es estrecha: solo lo pedagógico, no toda la educación', () => {
      expect(codes('pedagogía')).toEqual(['active_learning_methodologies']);
      expect(codes('educación')).toContain('active_learning_methodologies');
    });

    it('«tecnología» encuentra TIC, lo tecnológico, el software y la IA', () => {
      const result = codes('tecnología');
      expect(result.slice(0, 2).sort()).toEqual(
        ['ict_classroom_integration', 'it_project_management'].sort(),
      );
      expect(result).toEqual(
        expect.arrayContaining(['generative_ai_learning_content', 'nestjs']),
      );
      expect(result).not.toContain('video_editing');
    });

    it('«innovación» encuentra «innovación pedagógica»', () => {
      expect(codes('innovación')).toEqual(['active_learning_methodologies']);
    });
  });

  describe('reglas generales', () => {
    it('todas las palabras, en cualquier orden', () => {
      expect(codes('react interfaces')).toEqual(['react_frontend_development']);
      expect(codes('interfaces react')).toEqual(['react_frontend_development']);
    });

    it('las formas cortas del léxico son palabra exacta («BI» no es «bienestar»)', () => {
      const result = codes('datos');
      expect(result).toContain('power_bi_dashboards');
      expect(result).not.toContain('employee_wellbeing');
    });

    it('lo escrito con 4+ letras también vale dentro de una palabra', () => {
      expect(codes('script')).toEqual(['typescript']);
    });

    it('frases del léxico: «redes sociales»', () => {
      expect(codes('redes sociales')[0]).toBe('social_media_management');
    });

    it('solo palabras vacías: se buscan tal cual', () => {
      expect(codes('de').length).toBeGreaterThan(0);
    });

    it('sin consulta, todo coincide con la misma puntuación', () => {
      expect(codes('')).toHaveLength(CATALOG.length);
    });

    it('describe la interpretación de la consulta', () => {
      const terms = describeSkillQuery(parseSkillQuery('diseño ux/ui'));
      expect(terms.map((term) => term.text)).toEqual(['diseno', 'ux/ui']);
      expect(terms[0].alternatives).toContain('design');
      expect(terms[1].alternatives).toContain('experiencia de usuario');
    });
  });

  describe('mientras se escribe (10-dic-2026)', () => {
    const ia = () => [...codes('IA')].sort();

    it('«inteligencia» ya encuentra las skills de IA, después de lo literal', () => {
      const result = codes('inteligencia');
      expect(result).toEqual(expect.arrayContaining(ia()));
      expect(matchOf('inteligencia', 'generative_ai_learning_content')).toEqual(
        [{ term: 'inteligencia', field: 'skill', via: 'IA' }],
      );
    });

    it('«inteligencia a», «inteligencia art» e «intelig» también', () => {
      for (const q of ['inteligencia a', 'inteligencia art', 'intelig']) {
        expect(codes(q)).toEqual(expect.arrayContaining(ia()));
      }
    });

    it('«inteligencia de neg» completa «inteligencia de negocios» (BI), no IA', () => {
      const result = codes('inteligencia de neg');
      expect(result).toContain('power_bi_dashboards');
      expect(result).not.toContain('generative_ai_learning_content');
    });

    it('lo anterior al final se interpreta como siempre: «diseño inteligencia»', () => {
      expect(codes('diseño inteligencia')).toEqual(
        expect.arrayContaining(['generative_ai_learning_content']),
      );
      expect(codes('diseño inteligencia')).not.toContain(
        'machine_learning_models',
      );
    });

    it('no completa lo que ya es una forma del léxico ni su inicio («desar»)', () => {
      expect(parseSkillQuery('desarrollo').completion).toBeNull();
      expect(parseSkillQuery('desar').completion).toBeNull();
      // Una palabra a medias completa desde 5 letras.
      expect(parseSkillQuery('inte').completion).toBeNull();
      expect(parseSkillQuery('intel').completion).not.toBeNull();
    });

    it('solo agrega: lo que ya coincidía conserva puntuación y motivo', () => {
      const before = search('experiencia').find(
        (hit) => hit.item.code === 'customer_experience',
      );
      expect(before?.result.matches).toEqual([
        { term: 'experiencia', field: 'skill', via: null },
      ]);
      // Y ahora también trae UX por «experiencia de usuario».
      expect(codes('experiencia')).toEqual(
        expect.arrayContaining(['customer_experience', 'ux_ui_prototyping']),
      );
      expect(codes('experiencia')[0]).toBe('customer_experience');
    });
  });

  describe('siglas (10-dic-2026)', () => {
    it('una frase de 3+ palabras encuentra sus siglas como palabra exacta', () => {
      expect(codes('sistema de gestión de calidad')).toContain(
        'quality_management_system',
      );
      expect(
        matchOf('sistema de gestión de calidad', 'quality_management_system'),
      ).toEqual([
        { term: 'sistema de gestion de calidad', field: 'skill', via: 'SGC' },
      ]);
    });

    it('con 2 palabras no se deducen siglas («investigación aplicada» no es IA)', () => {
      expect(parseSkillQuery('investigación aplicada').acronym).toBeNull();
      expect(codes('investigación aplicada')).toEqual(['applied_research']);
    });

    it('de siglas a frase no: «IA» no encuentra «Investigación aplicada»', () => {
      expect(codes('IA')).not.toContain('applied_research');
      expect(codes('IA')).toHaveLength(3);
    });

    it('siglas del catálogo real con su significado', () => {
      expect(codes('inteligencia de negocios')).toContain(
        'power_bi_dashboards',
      );
      expect(codes('aprendizaje automático')).toEqual([
        'machine_learning_models',
      ]);
      expect(codes('ML')).toEqual(['machine_learning_models']);
    });
  });

  describe('léxico', () => {
    it('ids únicos y ninguna forma equivalente en dos entradas', () => {
      const ids = SKILL_LEXICON.map((entry) => entry.id);
      expect(new Set(ids).size).toBe(ids.length);
      const seen = new Map<string, string>();
      for (const entry of SKILL_LEXICON) {
        for (const form of entry.terms) {
          const key = parseSkillQuery(form).normalized;
          expect(key).not.toBe('');
          expect(seen.get(key) ?? entry.id).toBe(entry.id);
          seen.set(key, entry.id);
        }
      }
    });
  });
});
