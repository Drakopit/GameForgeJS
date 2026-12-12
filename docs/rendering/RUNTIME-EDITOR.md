# HDR, PBR, WGSL e WebGPU nos jogos e no Editor

Auditoria de 12/12/2026. Base examinada: GameForgeJS `ec72bce`, GameForgeJsEditor
`ffbf605` e GameForgeJS.Demos `7b6dcbe`, além da migração que acompanha este documento.
[Especificações e orçamento de renderização](NEXT-STAGES.md).

## Onde estamos

Há três entregas diferentes: demonstrar um algoritmo, expor a capacidade pela API do jogo e
permitir que o Editor abra, edite, pré-visualize e salve o mesmo documento que o jogo executa.
Os laboratórios reproduzem algoritmos e medições em Demos. O projeto de referência para autoria
já existente é Renderer Showcase 3D, com `game.workspace.json`, `resources.json`,
`gallery.gfscene.json` e shaders de projeto. Os seis laboratórios avançados continuam com
controles e pipelines próprios. O GLSL do Cosmic Lab passou a ser um `.gfshader` que o Editor pode
abrir no modo de código e pré-visualizar pelo passe post. A cena procedural completa e o seu
backend WGSL ainda precisam de um contrato de jogo.

| Recurso | Jogo hoje | Editor hoje | Trabalho para o primeiro fluxo utilizável |
| --- | --- | --- | --- |
| Mapas PBR | `StandardMaterial`, importação glTF e cenas já expõem base color, normal, AO, emissivo e ORM conforme o caminho. `gf_lights` usa expoente especular dependente de rugosidade. A ligação do mapa glTF metallic/roughness ao shading precisa ser verificada quando AO usa outra imagem. | Inspector 3D tem albedo, normal, rugosidade e metallic. Os modelos podem usar os materiais do GLB. Shader Graph expõe canais de superfície. | Separar sRGB de dados lineares, definir ORM e mapas separados, GGX opt-in, IBL pré-filtrada e teste glTF. Inspector deve usar os campos do runtime, permitir atribuir AO/ORM/emissivo e mostrar material GLB efetivo. |
| HDR e IBL | HDR Studio e Mesh Studio decodificam RGBE e amostram textura float nos próprios adaptadores. O post e o grading do WebGL da engine usam RGBA8. Perfis existentes controlam céu, fog e luz. | O plugin de ambiente edita `settings.environment`, imagens de céu, fog e camadas com preview. Faltam importação/preview HDRI, exposição e controle de tone mapping no fluxo de cena. | Decoder e recurso HDRI opcional, render target linear, resolve, tone mapping e fallback. Distinguir imagem de ambiente, iluminação IBL e saída para monitor HDR. Saída HDR de monitor fica fora do primeiro recorte. |
| GLSL, WGSL e pós-processamento | `ShaderAsset` lê `glsl`; `SetPostProcess` expõe resolução, cor e profundidade ao passe WebGL. O WGSL livre do Cosmic Lab é ligado e executado no exemplo. | Shader Studio tem código e grafo GLSL e preview post em WebGL. O grafo atual gera GLSL. A auditoria encontrou nenhum caminho de autoria e preview WGSL. | Variante WGSL opcional no documento, validação de estágios e recursos, convenções de cor/UV/depth/uniformes, execução do mesmo passe no backend GPU. No Editor, código, mensagens de compilação e preview com fallback declarado. Compilar grafos para WGSL é uma etapa posterior. |
| WebGPU | `gameforgejs/webgpu` é opt-in e desenha malha não iluminada, opaca e sem textura. `module3D` cria o renderizador WebGL. Sombras, materiais, instancing e pós dos laboratórios usam adaptadores de exemplo. | `PreviewViewport` usa `WebGL3DRenderer`. A disponibilidade do backend da engine deve governar a opção de preview. | Seleção explícita e probe com fallback, ciclo de vida e device loss, paridade de malhas, textura, luz, sombras, transparência e post no percurso da cena. Depois, usar a mesma fábrica no Preview e no Play. |
| Instancing, culling e LOD | `InstancedMesh` e batches de `SceneManifest3D` são existentes. O compute/indirect e os três LODs do enxame estão em Demos. | Objetos e prefabs podem ser editados separadamente. O piloto de enxame é construído por JavaScript. | Configuração opt-in de grupo, LOD e bounds; culling em CPU para fallback e compute para GPU. No Inspector, ligar níveis a modelos e editar distâncias. Os objetos continuam individualmente selecionáveis e serializados. |
| Skinning e morphs | CPU morph com delta normal/posição e tracks de peso já integrado no #50. As malhas com morph usam CPU, inclusive ao solicitar GPU skinning. O rosto Blender migrado usa essa API. | Existe preview de atores/GLB e há ferramentas para assets. A auditoria não encontrou autoria de pesos faciais e clips de morph por nó. | Primeiro expor pesos/clip ao Inspector e ao preview de atores. GPU morph+skin exige um stream/palette compartilhado por cor e sombra e prova com mais de um ator. |

## Esforço de implementação

Estimativas em **pessoa-semanas**, com testes e documentação. Os números são faixas de
engenharia para um recorte definido, não compromissos de calendário. Um recorte é um projeto
real, um GLB com mapas e morphs, um HDRI, uma luz de sombra, um passe post e dois backends.
A conversão completa de todo laboratório e a produção de arte estão fora das faixas.

| Ordem | Marco e dependências | Engine/Tools | Editor | Critério para o jogo |
| --- | --- | ---: | ---: | --- |
| P0 | Contrato, fixture declarativo e teste de round-trip | 0,5–1 | 0,5–1 | Mesmo workspace abre, salva e executa a partir de disco com outro commit de cena verificável. |
| P1 | Mapas PBR e HDR linear no WebGL. Reutilizar `StandardMaterial`, perfis e Shader Studio. | 2,5–4,5 | 1,5–3 | Importar GLB e HDRI, editar mapas e exposição, reabrir e jogar. Validar cor dos mapas e queda controlada em dispositivos sem target float. |
| P2 | WebGPU para a mesma cena e variantes WGSL manuais. Depende do contrato de materiais, attachments e convenções de P1. | 4–7 | 2–4 | Play e preview em WebGL, WebGPU explícito e fallback. Mesmo shader post lê cor/depth dos dois lados. Capturas, timestamps, resize e perda de contexto/device testados. |
| P3 | Compute culling/LOD e morph+skin em GPU. Depende da paridade dos passes de cor e sombra. | 3–6 | 1–3 | Repetir o enxame via API e checar contadores e paridade. Animar mais de um GLB, editar pesos/distâncias, salvar e testar sombra e fallback. |

**Até P1**: aproximadamente **5–9,5 pessoa-semanas** para HDR/PBR editáveis com WebGL.
**Até P2**: aproximadamente **11–20,5 pessoa-semanas** para esse recorte funcionar também em
WebGPU com WGSL manual. **Até P3**: aproximadamente **15–29,5 pessoa-semanas**.
Duas frentes podem trabalhar em paralelo a partir dos contratos acordados. As faixas aumentam
com paridade ampla de jogos existentes, dispositivos, graph-to-WGSL, renderização temporal,
saída HDR de monitor, streaming e otimização em hardware integrado. As APIs nativas de browser
e módulos opt-in preservam a base sem dependências de runtime.

## Implementação e aceitação

1. **Engine** publica esquema/validador e descritores de campos. As referências a recursos vão ao
   manifesto. O consumidor de cena resolve os mesmos objetos no Play e no viewport. Preservar
   campos desconhecidos e versões anteriores. Alertar explicitamente quando houver fallback.
2. **Editor** usa Inspector para ajustes comuns e estende Environment e Shader Studio com
   controles especializados. Preview e Play registram backend efetivo, capacidade e motivo do
   fallback. Um plugin de laboratório pode prover UI especializada sem duplicar formatos.
3. **Demos** mantém benchmark, cenas de referência, presets, capturas e readmes. Criar
   `game.workspace.json` e `.gfscene.json` para o recorte editável depois de ter os contratos
   reais. O index do Project Hub só anuncia workspaces que realmente abrem.
4. **Aceitação desktop** em checkout limpo, com Editor e engine pinados: importar GLB/shader/HDRI;
   alterar roughness, exposição e uma propriedade do shader; salvar; fechar; reabrir do disco;
   usar **Play this scene**. Conferir hashes de campos preservados e ver a mudança na imagem.
   Medir GPU p50/p95 e memória com cena, câmera, resolução e efeitos iguais. Repetir com
   WebGPU ausente e uma falha de compilação. Um benchmark isolado, um JSON aceito ou uma captura
   de navegador validam partes desse processo.

## Referências de implementação

- GameForgeJS: [Module3D](../../src/3d/Module3D.js), [SceneManifest3D](../../src/3d/Render3D/Scene/SceneManifest3D.js),
  [ModelMeshFactory](../../src/3d/Model/ModelMeshFactory.js), [ShaderAsset](../../src/3d/Render3D/Shader/ShaderAsset.js),
  [WebGL renderer](../../src/3d/Render3D/Renderer/WebGL3DRenderer.js),
  [WebGPU pilot](../../src/webgpu/index.js), [morph targets](../morph-targets.md).
- Editor: [viewport](https://github.com/Drakopit/GameForgeJsEditor/blob/ffbf605/src/editor/3d/preview-viewport.js),
  [Shader Studio preview](https://github.com/Drakopit/GameForgeJsEditor/blob/ffbf605/src/editor/shader/graph-preview.js),
  [Environment Editor](https://github.com/Drakopit/GameForgeJsEditor/tree/ffbf605/src/plugins/environment-editor).
- Demos: [repositório e catálogo](https://github.com/Drakopit/GameForgeJS.Demos).
