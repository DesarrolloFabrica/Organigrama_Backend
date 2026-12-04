# Exportador PDF · Textos institucionales para revisión final

**Estado (4-dic-2026, fase 8E.2):** las **diez descripciones** de la fase 8B
(dirección, coordinación general y las ocho coordinaciones) están aprobadas por
el responsable del proyecto para esta versión del documento
(`src/org-chart/pdf-export/pdf-texts.config.ts`, `aprobado: true`); el PDF ya no
les pone el sello «Borrador · por validar». Siguen pendientes:
- el texto del **anexo** (`aprobado: false`), que solo se imprime si hay personas
  activas fuera de la Dirección; en la versión vigente no aparece;
- el texto genérico `PDF_TEXTO_PENDIENTE`, que solo se usaría para una coordinación
  nueva sin texto configurado;
- las denominaciones de la tabla «Denominaciones pendientes de confirmación», que
  no llevan sello y no se modificaron.

Las tablas siguientes son el historial de propuestas (fases 7.3 y anteriores).

## Criterios

- Cada texto explica **la función** del área con lo que permiten afirmar:
  - el nombre oficial del área;
  - los cargos registrados de sus integrantes;
  - las agrupaciones funcionales del catálogo `core.school`.
- **No se deduce que una función no exista** porque no aparezca como equipo en
  el organigrama: la jerarquía y las funciones son cosas distintas.
- **Sin cifras en el texto**: las ponen los indicadores, que se calculan de
  los datos.
- **Qué hay que confirmar.** Lo que no está documentado institucionalmente se
  marca con «Confirmar». Lo marcado como **inferencia** se desprende de los
  cargos, pero no de un documento oficial.

**Fuentes** (versión vigente 4, copia local del 2-dic-2026):
- **A:** nombre del área (`core.area`).
- **C:** cargos de los integrantes (`core.role`).
- **G:** agrupaciones funcionales (`core.school`).
- **F:** etiquetas del frontend vigente.
- **E:** estructura jerárquica.

## Textos por sección

| # | Nombre oficial (registro) | Texto actual | Problemas encontrados | Texto corregido propuesto | Fuente | Confirmar institucionalmente |
|---|---|---|---|---|---|---|
| 1 | DIRECCIÓN GENERAL DE OPERACIONES | Encabeza la estructura de Operaciones. De ella depende la Coordinación General, que articula las coordinaciones de la dirección y sus equipos. Este documento presenta su organización vigente y las personas que la integran. | Describe la posición jerárquica, no la función de la dirección. | Dirección que encabeza el área de Operaciones y orienta, a través de la Coordinación General, la gestión de sus coordinaciones y equipos. | A, E | Misión o propósito oficial de la dirección. |
| 2 | COORDINACIÓN GENERAL DE OPERACIONES (cargo «Coordinador General Operaciones») | Enlace entre la Dirección General y las coordinaciones de Operaciones. Reúne en un solo punto la articulación de los equipos y cuenta con un equipo directo de apoyo a la gestión operativa. | Correcto, pero «reúne en un solo punto» es retórico. | Articula el trabajo de las coordinaciones de Operaciones entre sí y con la Dirección General, con el apoyo de un equipo de analistas operativos. | C («Analista operativo»), E | Funciones oficiales (p. ej. seguimiento, planeación). |
| 3 | B2B | Coordinación orientada a la atención de clientes institucionales y empresariales (modelo B2B, de organización a organización) dentro de la Dirección de Operaciones. | La lectura «clientes institucionales y empresariales» es una **inferencia** de la sigla. Los cargos hablan de **vinculaciones**. | Coordinación que gestiona las vinculaciones con organizaciones (modelo B2B, de organización a organización) dentro de la Dirección de Operaciones. | A, C («Supervisor B2B», «Auxiliar gestor vinculaciones») | Qué se vincula (convenios, estudiantes, empresas) y el nombre visible: el frontend dice «Coordinación B2B». |
| 4 | ESPECIALIZACIONES | Coordinación a cargo de la operación de los programas de especialización dentro de la Dirección de Operaciones. | Correcto pero genérico. | Coordinación responsable de la operación de los programas de especialización, con líderes de innovación y transformación educativa asignados a sus programas. | A, C («Líder de innovación y transformación edu. — esp. …», «Lite»), G | Significado de «LITE» (inferencia: Líder de Innovación y Transformación Educativa). Nombre visible: el frontend dice «Escuela de Especializaciones». |
| 5 | FÁBRICA Y DESARROLLO (cargo «Coordinador de Fábrica Contenido y Desarrollo») | Coordinación de la fábrica de contenidos y del desarrollo. Agrupa equipos especializados de desarrollo, análisis de contenido, marketing y producción. | En la fase 4 propuse quitar «marketing y producción» por la estructura: **era un error**. El catálogo registra esas funciones (creación de contenidos académicos, diseño de contenido, producción audiovisual, datos, marketing, desarrollo). Hoy no hay personas activas en Marketing. | Coordinación que produce contenidos y soluciones digitales para la formación: creación y diseño de contenidos académicos, producción audiovisual, datos y desarrollo de software. | A, C (analistas de diseño, editores, realizadores, diseñadores UX/UI, desarrolladores), G | Si «marketing» sigue siendo función del área. Significado de «GIF». Si «para la formación» describe bien el alcance. |
| 6 | HOMOLOGACIONES (líder: cargo «Líder de Servicio»; agrupación «SERVICIO») | Coordinación del servicio de homologaciones. Organiza su trabajo en equipos de homologaciones externas y de transferencias internas. | «Organiza en equipos» es una afirmación estructural que el organigrama no muestra (sin equipos con líder). Las **funciones** de homologaciones externas y transferencias internas pueden existir: el frontend tiene emblemas para ambas. | Coordinación del servicio de homologaciones, que atiende las homologaciones externas y las transferencias internas, con un equipo de gestión académica y de servicio. | A, C («Auxiliar administrativo de gestión académica», «Auxiliar de servicio», «Analista de servicio»), F (emblemas «Homologaciones Externas» y «Transferencias Internas») | Que ambas funciones sigan vigentes. Nombre visible: el frontend usa «Servicio» para su líder. |
| 7 | OPERACIÓN ACADÉMICA | Coordinación de la operación académica de las escuelas. Cada escuela cuenta con un líder y un equipo propio; la coordinación dispone además de un equipo directo de análisis operativo. | «Equipo directo de análisis operativo» no está en la estructura vigente (equipo directo 0). Además, la función de análisis puede existir en otra parte («Analista académica BE»). Debe confirmarse antes de afirmarla. | Coordinación de la operación académica de las escuelas. Cada escuela cuenta con un coordinador y un equipo de líderes de innovación y transformación educativa. | A, C («Coordinador escuela …», «Lite», «Líder de innovación y transformación educativa»), G, E | Funciones oficiales de la coordinación. Significado de «LITE». Si existe un equipo o función de análisis operativo. |
| 8 | PRÁCTICAS (cargo «Coordinador Desarrollo Profesional») | Coordinación de Desarrollo Profesional, responsable del área de Prácticas dentro de la Dirección de Operaciones. | No dice qué hace. | Coordinación de Desarrollo Profesional, responsable de la gestión de las prácticas: acompañamiento a los practicantes, gestión administrativa y apoyo laboral y psicosocial. | A, C («Facilitador de prácticas», «Auxiliar administrativo de prácticas», «Psicólogo organizacional», «Analista de apoyo laboral», «Analista de prácticas») | **Nombre visible** («Prácticas» o «Desarrollo Profesional»: el frontend usa la segunda). Si las prácticas son de estudiantes (**inferencia**). Si «psicosocial» describe bien la función de los psicólogos organizacionales. |
| 9 | PROYECCIÓN SOCIAL | Coordinación de Proyección Social dentro de la Dirección de Operaciones. | No describe la función. | Coordinación que desarrolla la proyección social de la institución mediante proyectos de innovación social, alianzas y relacionamiento. | A, C («Gestor de proyección social», «Gestor innovación social», «Gestor alianzas y relacionamiento», «Analista de proyección social») | Alcance oficial (comunidad, extensión, responsabilidad social). |
| 10 | SABER PRO (cargo «Coordinador Pruebas Saber») | Coordinación encargada de los asuntos relacionados con las pruebas Saber Pro dentro de la Dirección de Operaciones. | «Asuntos relacionados» es vago. Los cargos muestran la función con precisión. | Coordinación que prepara y acompaña el proceso de las pruebas Saber Pro, con profesionales por competencia (lectura crítica, razonamiento cuantitativo, competencias ciudadanas, comunicación e inglés) y análisis de datos y resultados. | A, C (un profesional por competencia, «Profesional en estadística», «Analista de datos», «Experto modelos evaluación pedagógica», «Experto calidad cumplimiento académico») | Si la preparación es de estudiantes (**inferencia**). Nombre visible: el frontend dice «Pruebas Saber». |
| 11 | Anexo «Otras personas del organigrama» | Personas activas de la versión vigente del organigrama que no dependen de la Dirección ni de una coordinación, por ejemplo porque su jefe registrado está inactivo. Se incluyen para que el documento esté completo. | Con los datos reales no aparece (0 personas). | Sin cambios. | Regla del exportador | Si el anexo debe existir o si esos casos se corrigen en los datos. |

## Textos fijos de la plantilla (también por validar)

| Ubicación | Texto | Confirmar |
|---|---|---|
| Portada · antetítulo | «Documento institucional · Estructura vigente» | «Documento institucional» |
| Portada · subtítulo | «Estructura organizacional, coordinaciones y personas que la integran.» | — |
| Portada · clasificación | «Uso interno» | Clasificación de la información |
| Índice | «El documento recorre la estructura de arriba hacia abajo: primero la Dirección, luego la Coordinación General y después cada coordinación con sus equipos.» | — |
| Retrato sin foto | «Fotografía no disponible» (antes «Sin foto») | — |

## Denominaciones pendientes de confirmación

No se adoptó ninguna. Los datos disponibles no permiten determinarlas con
certeza.

| Caso | Lo que muestra el PDF hoy | Lo que dicen los datos | Pendiente |
|---|---|---|---|
| Subequipo de Negocios (líder: persona 1093) | «Equipo de <nombre del líder>» | Líder con cargo «LITE», agrupación «NEGOCIOS»; su único integrante es «Auxiliar consultorio jurídico» | Nombre oficial del subequipo. Que el integrante sea del consultorio jurídico es un indicio, **no** una denominación. |
| Equipo «GIF» (Fábrica) | «GIF» (etiqueta del frontend «Fábrica · GIF») | Líder con cargo «Líder de contenidos académicos» y agrupación «DATOS». Integrantes con cargos «GIF humanidades y transversales», «GIF publicidad», «GIF negocios y administración», «GIF matemáticas», «GIF multimedia» y analistas de diseño | Significado de «GIF» y nombre oficial (¿Contenidos Académicos? ¿GIF?). |
| Equipo «Desarrollo» (Fábrica) | «Desarrollo» | Líder con cargo «Líder de desarrollo» y agrupación «DESARROLLO»; el frontend dice «Fábrica · Desarrollo» | Coherente; confirmar. |
| Agrupaciones de Fábrica | El PDF agrupa por jerarquía (2 equipos con líder) | El catálogo agrupa por función (diseño 21, audiovisual 7, desarrollo 6, contenidos académicos 5, datos 1) | Si el PDF debe mostrar también las agrupaciones funcionales (decisión de diseño). |
| Escuelas de Operación Académica | Escuela de Bellas Artes, de Ingenierías, de Negocios, de Transformación Empresarial y de Transversales (etiquetas del frontend) | Catálogo: «BELLAS ARTES», «INGENIERIA», «NEGOCIOS», «TRANSFORMACIÓN EMPRESARIAL», «TRANSVERSALES». El cargo de la persona 1079 dice «Coordinador escuela transformación negocios» | «Ingeniería» o «Ingenierías». Si Negocios se llama «Negocios» o «Transformación de Negocios». |
| Coordinaciones con dos nombres | Nombre del área | Frontend: «Desarrollo Profesional» (Prácticas), «Escuela de Especializaciones», «Servicio» (líder de Homologaciones), «Pruebas Saber», «Coordinación B2B» | Nombre visible oficial de cada una. |
| Cargo «LITE» | «Lite» (cargo tal cual) | 48 personas en Operación Académica y 9 en Especializaciones; en las mismas áreas existe «Líder de innovación y transformación educativa» | Si «LITE» es la sigla de ese cargo, para mostrarla expandida. No se cambió. |

## Propuestas de la fase 7.3 (2-dic-2026), pendientes de aprobación

Las presentó el asistente en la fase 7.3; reemplazan las de la tabla anterior. **No están aplicadas:** el PDF sigue mostrando los textos actuales con «Borrador · por validar».

| Clave | Sección | Texto propuesto | Confirmar |
|---|---|---|---|
| `direccion` | Dirección General de Operaciones | Dirección responsable del área de Operaciones. A través de la Coordinación General, orienta el trabajo de las coordinaciones y equipos que presenta este documento. | Misión oficial; el verbo «orienta» |
| `coordinacionGeneral` | Coordinación General | Coordinación que articula el trabajo de las coordinaciones de Operaciones entre sí y con la Dirección General, con el apoyo de un equipo de analistas operativos. | Funciones oficiales |
| `operacionAcademica` | Operación Académica | Coordinación de la operación académica de las escuelas. Cada escuela cuenta con un coordinador y un equipo de líderes de innovación y transformación educativa. | Sigla «LITE»; «Analista académica BE»; Ingeniería o Ingenierías |
| `fabrica` | Fábrica | Coordinación responsable de producir contenidos y desarrollar soluciones digitales. Entre sus funciones están el diseño y la creación de contenidos académicos, la producción audiovisual y el desarrollo de software. | Datos y Marketing; «GIF»; nombre visible |
| `b2b` | B2B | Coordinación que gestiona las vinculaciones con organizaciones bajo el modelo B2B (de organización a organización). | Qué se vincula |
| `homologaciones` | Homologaciones | Coordinación que atiende el servicio de homologaciones, incluidas las homologaciones externas y las transferencias internas, con un equipo de servicio y de gestión académica. | Que ambas funciones sigan vigentes |
| `practicas` | Prácticas / Desarrollo Profesional | Coordinación de Desarrollo Profesional, responsable de la gestión de las prácticas, con facilitadores de prácticas, gestión administrativa, apoyo laboral y psicología organizacional. | Nombre visible; si las prácticas son de estudiantes |
| `proyeccionSocial` | Proyección Social | Coordinación que desarrolla la proyección social de la institución mediante proyectos de innovación social, alianzas y relacionamiento. | Alcance oficial; relación con el consultorio jurídico |
| `saberPro` | Saber Pro | Coordinación que prepara y acompaña el proceso de las pruebas Saber Pro, con profesionales por competencia evaluada, especialistas en evaluación pedagógica y análisis estadístico de los resultados. | Si es preparación de estudiantes; nombre visible |
| `especializaciones` | Especializaciones | Coordinación responsable de la operación de los programas de especialización, con un equipo de líderes de innovación y transformación educativa. | Sigla «LITE»; nombre visible |

### Cómo se aplica la aprobación (cambio localizado)

1. Editar **solo** `src/org-chart/pdf-export/pdf-texts.config.ts`. Por cada clave aprobada:
   - reemplazar `texto` por el texto aprobado;
   - poner `aprobado: true` (desaparece el sello «Borrador · por validar» de esa sección);
   - actualizar `base` con la referencia de la aprobación.
2. Comprobar:
   - `npx jest src/org-chart/pdf-export/pdf-texts.config.spec.ts`: claves, límites, sin cifras y copia tal cual al modelo;
   - `pdf-structure.builder.spec.ts`;
   - regenerar el documento: solo deben cambiar los párrafos descriptivos y los sellos.
3. No se toca el constructor del modelo ni el renderizador. Las denominaciones visibles (nombres de secciones) son otra configuración (`pdf-sections.config.ts`) y requieren su propia aprobación.
