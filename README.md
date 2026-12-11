# EditorPDF

Editor de PDF que funciona en el navegador. Rota, ordena, une, separa, numera y firma documentos, y convierte fotos en PDF.

**Tus archivos nunca se suben a ningún servidor:** todo se procesa en tu propia computadora o celular.

👉 **Usarlo:** https://joseaad1-hash.github.io/EditorPDF/

![Captura de EditorPDF](captura.png)

## Qué puede hacer

**Páginas**
- Ver las páginas en miniatura o en grande (← → para cambiar de página).
- Rotar páginas sueltas o varias a la vez.
- Reordenar arrastrando las miniaturas o con las flechas ‹ ›.
- Duplicar, eliminar e insertar páginas en blanco.
- Seleccionar por números, por ejemplo `1-3, 6, 9-12`.
- Deshacer cualquier cambio (botón **Deshacer** o Ctrl+Z).

**Unir y separar**
- Agregar páginas de otros PDF y elegir cuáles y dónde ponerlas.
- Extraer las páginas seleccionadas a un PDF nuevo.
- Dividir un PDF cada N páginas o por rangos (se descarga un .zip).

**Convertir**
- Fotos o imágenes (JPG, PNG, WebP) a PDF, en tamaño Carta, A4, Oficio o igual que la imagen.
- Páginas de PDF a imágenes JPG o PNG (100, 150 o 300 ppp).

**Editar el contenido**
- Numerar páginas ("Página 1 de 10", "1 de 10", "1" o "- 1 -"), con opción de saltar la portada.
- Marca de agua en diagonal (por ejemplo, COPIA o CONFIDENCIAL).
- Firmar: dibuja tu firma con el mouse o el dedo y colócala donde quieras. Puede recordarse en tu navegador.

**App**
- Funciona sin internet después de abrirla una vez.
- Se puede instalar en la computadora o el celular (botón **Instalar app** o el menú del navegador).

## Archivos del proyecto

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La página principal |
| `styles.css` | El diseño |
| `app.js` | Toda la lógica de la app |
| `sw.js` | Permite usarla sin internet |
| `manifest.webmanifest`, `icon*.png`, `icon.svg` | Nombre e ícono para instalarla |
| `lib/` | Librerías para leer y crear PDF y archivos .zip |
| `fonts/` | Tipografía IBM Plex |

## Cómo actualizarla

1. Sube los archivos modificados al repositorio (botón **Add file → Upload files**).
2. Si cambiaste algo, abre `sw.js` y sube el número de `VERSION` (por ejemplo, de `editorpdf-v1` a `editorpdf-v2`) para que todos reciban la versión nueva.
3. GitHub Pages publica los cambios en uno o dos minutos.

## Créditos

- [PDF.js](https://github.com/mozilla/pdf.js) (Mozilla), licencia Apache 2.0: muestra los PDF.
- [pdf-lib](https://github.com/Hopding/pdf-lib), licencia MIT: crea y modifica los PDF.
- [JSZip](https://github.com/Stuk/jszip), licencia MIT: crea los archivos .zip.
- [IBM Plex](https://github.com/IBM/plex), licencia SIL Open Font License.
