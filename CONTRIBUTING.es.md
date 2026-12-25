<p align="right"><a href="CONTRIBUTING.md">English</a> · <strong>Español</strong></p>

# Cómo contribuir

Gracias por tu interés en OpenFactory.

1. Abre un issue antes de un cambio grande, para acordar el enfoque.
2. Crea una rama desde `main` y envía un pull request con un solo tema.
3. Antes de enviarlo, corre:

   ```bash
   pnpm install
   pnpm typecheck
   pnpm test
   pnpm e2e      # si tocaste la app de administración o la API que usa
   ```

4. Agrega pruebas para lo que cambies. Si cambia una respuesta de la API, revisa también las pruebas de contrato (`packages/contract-tests`) y anota la diferencia en [docs/diferencias.md](docs/diferencias.md).
5. Los textos nuevos de la app de administración van en español en el código y traducidos en `apps/admin/src/locales`.

**No copies código de los paquetes comerciales de DreamFactory.** Si adaptas código abierto de terceros, indica su origen y agrégalo a [NOTICE](NOTICE).

No incluyas claves, contraseñas ni datos reales en el código, las pruebas o las capturas. Las vulnerabilidades se reportan como indica [SECURITY.es.md](SECURITY.es.md), nunca en un issue público.

Al contribuir aceptas que tu aporte se publique con la licencia [Apache 2.0](LICENSE).
