# Siguiente

PWA móvil para registrar series y episodios vistos. Importa carátulas, temporadas y episodios desde TVmaze o TMDB y guarda el progreso localmente en el dispositivo.

Cada episodio puede marcarse como visto y valorarse del 1 al 10. Las valoraciones forman parte de la copia de seguridad.

## Diario privado

- Impresión, ánimo, predicción y frase o momento por episodio.
- Episodios favoritos y cronología personal de visionado.
- Recordatorio «Antes de continuar» al volver a una serie.
- Estados personales: viendo, pendiente, en pausa, quizá vuelva o abandonada.
- Recomendador basado únicamente en la biblioteca, el tiempo disponible y el ánimo.
- Resumen y balance personal de cada temporada.

Toda esta información se almacena localmente y se incluye al exportar una copia de seguridad.

## Probar en local

Desde esta carpeta:

```powershell
python -m http.server 4173 --bind 127.0.0.1
```

Después abre `http://127.0.0.1:4173`.

## Catálogo y TMDB opcional

La búsqueda funciona directamente con TVmaze sin crear ninguna cuenta. TMDB puede conectarse de forma opcional para obtener contenido en español cuando esté disponible.

1. Crea una cuenta en [TMDB](https://www.themoviedb.org/signup).
2. Solicita una credencial en [Ajustes de API](https://www.themoviedb.org/settings/api).
3. En la aplicación, abre **Ajustes**, pega preferentemente el token de lectura v4 y pulsa **Guardar**.

La credencial se almacena en el dispositivo. No forma parte del código ni de las copias publicadas de la aplicación.

## Instalar en iPhone

La aplicación debe estar publicada mediante HTTPS. Abre su dirección en Safari, pulsa **Compartir** y selecciona **Añadir a pantalla de inicio**.

## Datos

La biblioteca y el progreso se guardan en el almacenamiento del navegador. Usa **Ajustes → Exportar copia de seguridad** antes de borrar datos de Safari o cambiar de dispositivo.
