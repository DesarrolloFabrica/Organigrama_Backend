# Exportador PDF · Inventario de textos pendientes de aprobación

**Estado (2-dic-2026): ningún texto está aprobado.** Todos se muestran con el
sello «Borrador · por validar» (`aprobado: false` en
`src/org-chart/pdf-export/pdf-texts.config.ts`).

**Criterio de redacción:**
- solo se afirma lo que se desprende de la estructura o de los nombres
  oficiales;
- las cifras las ponen los indicadores, calculados de los datos.

**Contraste con datos reales.** Cada texto se cruzó con la estructura real de
la versión vigente (versión 4, copia local del 2-dic-2026). Los casos en que
el borrador **afirma algo que los datos no muestran** están marcados con ⚠ y
tienen una redacción alternativa propuesta. No se aplicó ninguna: se revisan
uno por uno.

**Cómo aprobar un texto:**
1. Reemplace `texto` en `pdf-texts.config.ts`.
2. Cambie `aprobado: true`. El sello desaparece solo; no hay que tocar la
   plantilla.

## Textos por sección

| # | Sección | Texto propuesto (vigente en el borrador) | Fuente usada | Pendiente de confirmar | Contraste con datos reales |
|---|---|---|---|---|---|
| 1 | Dirección General de Operaciones | Encabeza la estructura de Operaciones. De ella depende la Coordinación General, que articula las coordinaciones de la dirección y sus equipos. Este documento presenta su organización vigente y las personas que la integran. | Posición raíz del organigrama | Misión o propósito oficial de la dirección | Coherente: raíz con la Coordinación General y 8 coordinaciones |
| 2 | Coordinación General de Operaciones | Enlace entre la Dirección General y las coordinaciones de Operaciones. Reúne en un solo punto la articulación de los equipos y cuenta con un equipo directo de apoyo a la gestión operativa. | Depende de la Dirección; de ella cuelgan las cabezas de coordinación | Funciones oficiales | Coherente: 8 coordinaciones a cargo y equipo directo de 4 analistas operativos |
| 3 | B2B | Coordinación orientada a la atención de clientes institucionales y empresariales (modelo B2B, de organización a organización) dentro de la Dirección de Operaciones. | Sigla del área y cargo «Supervisor B2B» | **Alcance real**: la lectura de la sigla es una inferencia | Responsable con cargo «Supervisor B2B» y equipo de 4 |
| 4 | Especializaciones | Coordinación a cargo de la operación de los programas de especialización dentro de la Dirección de Operaciones. | Nombre del área y cargo «Coordinador de Especializaciones» | Alcance | Coherente |
| 5 | Fábrica y Desarrollo | Coordinación de la fábrica de contenidos y del desarrollo. Agrupa equipos especializados de desarrollo, análisis de contenido, marketing y producción. | Cargo «Coordinador de Fábrica de Contenido y Desarrollo» e iconos de equipos del frontend | Significado de **GIF**; nombres oficiales de los equipos | ⚠ Hoy hay **2 equipos con líder: Desarrollo y GIF**. No hay equipos de marketing ni de producción en la versión vigente. **Propuesta:** «Coordinación de la fábrica de contenidos y del desarrollo. Organiza su trabajo en los equipos de Desarrollo y GIF.» |
| 6 | Homologaciones | Coordinación del servicio de homologaciones. Organiza su trabajo en equipos de homologaciones externas y de transferencias internas. | Nombre del área, cargo «Líder de Servicio» e iconos del frontend | Si existen esos dos equipos | ⚠ Hoy **no hay equipos con líder**: un responsable con un equipo directo de 13. **Propuesta:** «Coordinación del servicio de homologaciones dentro de la Dirección de Operaciones.» |
| 7 | Operación Académica | Coordinación de la operación académica de las escuelas. Cada escuela cuenta con un líder y un equipo propio; la coordinación dispone además de un equipo directo de análisis operativo. | Nombre del área, cargo del responsable y escuelas | Lista oficial de escuelas | ⚠ Las 5 escuelas tienen líder y equipo (correcto), pero el **equipo directo es 0**. **Propuesta:** «Coordinación de la operación académica de las escuelas. Cada escuela cuenta con un coordinador y un equipo propio.» |
| 8 | Prácticas | Coordinación de Desarrollo Profesional, responsable del área de Prácticas dentro de la Dirección de Operaciones. | Área «PRACTICAS» y cargo «Coordinador Desarrollo Profesional» | **Nombre visible** («Prácticas» o «Desarrollo Profesional») y alcance. El frontend usa «Desarrollo Profesional» como etiqueta del emblema; el PDF muestra el área | Coherente: responsable y equipo directo de 30 |
| 9 | Proyección Social | Coordinación de Proyección Social dentro de la Dirección de Operaciones. | Solo el nombre del área | **Falta la descripción** | Coherente, pero sin contenido |
| 10 | Saber Pro | Coordinación encargada de los asuntos relacionados con las pruebas Saber Pro dentro de la Dirección de Operaciones. | Área «SABER PRO» y cargo «Coordinador Pruebas Saber» | Alcance | Coherente: equipo de 10, la mayoría con cargos de competencias genéricas |
| 11 | Anexo «Otras personas del organigrama» | Personas activas de la versión vigente del organigrama que no dependen de la Dirección ni de una coordinación, por ejemplo porque su jefe registrado está inactivo. Se incluyen para que el documento esté completo. | Regla del exportador | Si el anexo debe existir o si esos casos se corrigen en los datos | Con los datos reales **no aparece** (0 personas) |
| — | Área sin texto configurado | «Descripción pendiente de redactar y validar.» | — | Texto para cualquier coordinación nueva | No aplica hoy (las 8 tienen texto) |

## Otros textos fijos del documento (también por validar)

Están en la plantilla (`plantilla/js/paginas.js`), no en la configuración. Se
heredaron del prototipo aprobado.

| Ubicación | Texto | Pendiente |
|---|---|---|
| Portada · antetítulo | «Documento institucional · Estructura vigente» | Confirmar «Documento institucional» |
| Portada · subtítulo | «Estructura organizacional, coordinaciones y personas que la integran.» | — |
| Portada · clasificación | «Uso interno» | Confirmar la clasificación de la información |
| Índice | «El documento recorre la estructura de arriba hacia abajo: primero la Dirección, luego la Coordinación General y después cada coordinación con sus equipos.» | — |
| Índice · pie | «Cada fila es un enlace a su página. El color y el icono identifican a cada unidad en todo el documento.» | — |
| Guía «Cómo leer esta sección» | Bloques de equipo, marca «Líder» y sub-equipos | — |

## Nombres de equipos (no son textos explicativos, pero también se ven)

Salen de las mismas reglas de identidad del frontend vigente:
- **Escuelas:** Escuela de Ingenierías, de Transversales, de Negocios, de Bellas
  Artes y de Transformación Empresarial.
- **Fábrica:** Desarrollo y GIF.
- **Equipos sin regla:** el nombre se deriva del cargo o de la persona. Hoy
  solo hay uno: el subequipo de Negocios encabezado por la persona 1093
  (cargo «LITE»), que aparece como «Equipo de <nombre>». **Pendiente:**
  confirmar si ese subequipo debe tener un nombre propio.
