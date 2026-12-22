# Pipeline de programas (compilação de shaders sem bloqueio)

Fase 1 da auditoria da Mistfen Swamp 3D (MF-01, MF-02, MF-24; GameForgeJS.Demos `docs/AUDITORIA-MISTFEN-2026-12-22.md`).

## Problema

Antes, cada programa era criado por `new Shader(gl, vertex, fragment)`. Esse construtor compilava, ligava e consultava `LINK_STATUS` na hora, e a thread principal esperava a compilação do driver.

O `KHR_parallel_shader_compile` só era usado num lote de até 24 programas de cor, nos dois primeiros quadros. Os outros programas eram compilados de forma síncrona no primeiro uso, num quadro qualquer. Isso valia para a base, o céu, o IBL, a sombra, os pré-passes, o pós-processamento e as variantes que apareciam depois.

Na RTX 3060 com cache frio, o perfil de CPU da abertura da Mistfen mostrou 19,36 s dentro de `Shader.#createProgram`, numa única tarefa.

## Contrato atual

`ProgramPipeline` (`src/3d/Render3D/Shader/ProgramPipeline.js`) é o **único** caminho de compilação. Existe um por contexto WebGL (`ProgramPipeline.For(gl)`).

1. **`Request(vertex, fragment, label, kind)`**
   - Submete um `ShaderLink`: `compileShader` e `linkProgram`, sem consultar status.
   - Devolve na hora um `Shader` pendente.
   - Pedidos com as mesmas fontes compartilham o mesmo link.
   - Uma falha já conhecida lança o erro de novo, para o chamador cair no seu fallback, que já existia. Não há nova tentativa em laço.
2. **`BeginFrame()`**, chamado pelo `RenderFrame` em cada quadro:
   - completa os links que o driver terminou, dentro de um orçamento de 4 ms;
   - com `KHR_parallel_shader_compile`, usa `COMPLETION_STATUS_KHR`, uma consulta que não espera.
3. **Desenho com programa pendente:**
   - a malha é pulada (`readiness.frame.skippedDraws`);
   - um passe com vários programas (AO, SSR, decalques, sombras de contato, volumétrico, TAA, DOF, motion blur, bloom, lens flare, céu) é pulado inteiro (`deferredPasses`);
   - `Shader.Use()` de um pendente liga o *placeholder*, um programa cujo triângulo fica fora do volume de recorte. Nenhum substituto é silencioso.
4. **Resultados guardados esperam os programas:** o IBL, as capturas de sondas, os arrays de camadas de terreno e os tiles de sombra local só são gravados com todos os programas prontos. Um tile desenhado com um projetor pulado é refeito.
5. **Recursos dos programas lit:** enquanto um programa de IBL, AO, decalques, sombra de contato ou SSR ainda liga, as malhas também esperam. Pedidas sem o recurso, gerariam variantes descartadas alguns quadros depois.
6. **Pré-aquecimento:** no primeiro quadro com os recursos estáveis, o programa de cor de **todos** os objetos da cena (não só os visíveis) é pedido. Um corte de câmera ou um objeto que entra em quadro já encontra o programa ligado. A chave é a cena, o número de objetos e os recursos do quadro.
7. **Síncrono:** `Render()`, captura, `ShaderAssetError` e testes usam `Synchronous()`.
   - Ali os programas são completados antes do uso, pelos mesmos links.
   - `Render()` termina com `CompleteAll()`, sem nada pendente.
   - Os quadros de `Render()` são chamada a chamada iguais aos de antes. Os hashes "master" do Tools conferem; só o ciclo de compilação fica fora do log.

**Sem a extensão (caminho de compatibilidade documentado):**
- cada link é seguido de um `fenceSync`;
- o link é completado quando a cerca sinaliza (`getSyncParameter`, que o WebGL2 responde sem esperar);
- um contexto sem cercas completa o link mais antigo a cada quadro.

**Perda de contexto:** `webglcontextlost` esquece os registros, e o contexto restaurado compila de novo. `WebGL3DRenderer.ReleaseContext` chama `Release()`.

## Prontidão (`WebGL3DRenderer.readiness`)

```js
{
  programs: { requested, ready, pending, failed },
  frame: { draws, objects, skippedDraws, skippedPasses, deferredPasses, complete },
  skippedDraws, compileMs, longestCompleteMs, parallel, deferring,
  textures: { loading, uploaded, failed },   // Texture.Counters(gl)
  buffers: { geometries },
  frames,
  ready,          // quadro completo, nada ligando, nada carregando
}
```

- `frame.objects > 0` marca a primeira imagem com malhas.
- `ready` marca a qualidade completa.

O Editor usa esses dados na tela de abertura (fase "Compilando shaders", com contagens) e na barra de status. Qualquer jogo pode usá-los numa tela de carga.

Quando a fila esvazia depois de desenhos pulados, o console mostra uma linha (`console.info`) com programas, tempo e desenhos que esperaram.

## Migração

- `new Shader(gl, vertex, fragment)` foi **removido**. A chamada lança um erro que indica `ProgramPipeline.For(gl).Request(vertex, fragment, label)`.
- Para precisar do programa pronto na hora (pré-visualização de shader, verificação), use `pipeline.Synchronous(() => pipeline.Request(...))` ou `pipeline.Await(shader)`.
- Nenhum formato autorado mudou. As substituições de shader de projeto (`resources.json` → `shaders`) passam pelo mesmo pipeline. Por isso não há conversor.
- Chamadores migrados nesta fase: o renderer (≈22 locais), o Editor (`editor3d.js`, substituições de projeto; `shader-preview.js`) e o Tools (`runtime/scripts/output-transform-check.mjs`).

## Testes

- Tools `runtime/test/program-pipeline.test.mjs`:
  - nenhuma consulta bloqueante a um programa ligando;
  - contagem de pulos;
  - deduplicação;
  - pré-aquecimento;
  - caminho por cercas e sem cercas;
  - falha sem tempestade de recompilação;
  - escopo por contexto;
  - erro de `new Shader`.
- Tools `runtime/test/program-lifecycle.test.mjs` e os hashes "master" (`support/ProgramLog.mjs`).
