# GameForgeJS × AAA: levantamento de gaps de renderização

Este documento compara o renderer do GameForgeJS com o nível de renderização de *Mortal Kombat 1* (2023,
NetherRealm, Unreal Engine 4) e *GTA V* (RAGE; PC 2015, Enhanced 2022 nos consoles e 2025 no PC). Ele
diz o que falta para PBR, mapas PBR, HDR e afins, e em que ordem fazer. É só um plano e não muda
código. Ele complementa [`NEXT-STAGES.md`](NEXT-STAGES.md) (citado como **NS**) e não o substitui:
cada item já planejado lá aparece com o ID original (D*, H*, M*, I*, P*). Itens novos usam o prefixo **G**.

**Revisões:**

- GameForgeJS `master` `ec72bce`, citado sem prefixo (`arquivo:linha`).
- HighlandTactics3D `origin/master` `622c3bb` (prefixo `HT3D`). Ele pina o engine em `ec72bce`
  (`HT3D engine.lock.json:3`).

**Legenda:**

- ✅ existe; ◐ parcial ou aproximado; ✗ ausente.
- **(inf.)** é uma inferência a partir de recursos padrão do UE4/RAGE, sem confirmação pública.
- **(?)** é incerto. **(est.)** é uma estimativa de custo, não uma medição.
- **Esforço:** S ≤ 2 dias, M 3–5 dias, L 1–2 semanas, XL > 2 semanas, para um dev com testes (a
  mesma escala de NS).

---

## Sumário executivo

Hoje o GameForgeJS é um renderer *forward* WebGL2 *display-referred*: Lambert + Blinn-Phong, sem
IBL, sem HDR e sem decodificação sRGB. Ele já tem boas bases: mapas PBR lidos, sombra direcional
ajustada com PCF 3×3, skinning na GPU, instancing, culling por frustum, grading com LUT, profiler
por passe e um fixture determinístico. Em relação ao *pipeline* de imagem de MK1/GTA V, uma
estimativa grosseira e subjetiva fica assim:

| Área | Percentual |
| --- | ---: |
| Formação de imagem (sRGB, HDR, tonemap, exposição) | ≈ 10% |
| BRDF/materiais | ≈ 20% |
| Mapas PBR | ≈ 70%: lidos, mas interpretados de forma não física |
| IBL/reflexões | ≈ 10% |
| Sombras | ≈ 30% |
| AO/GI | ≈ 5% |
| Pós (bloom, AA, DOF, MB) | ≈ 15% |
| Personagens (skin, cabelo, olhos, morph na GPU) | ≈ 20% |
| Ambiente (névoa, água, céu, partículas) | ≈ 35% |
| Visibilidade/escala (LOD, oclusão, compressão) | ≈ 25% |

A maior alavanca **não** é um efeito novo. É corrigir a formação de imagem: espaço linear, HDR,
tonemap e uma BRDF microfacetada com IBL. Sem isso, nenhum mapa PBR "parece PBR". Quase tudo da
Fase 1 já está planejado em NS. Ainda assim, mesmo com um renderer perfeito, a maior parte do
visual AAA vem de **conteúdo**: scan, mocap, captura facial e centenas de artistas (§3.3). Para
Highland, que usa câmera ortográfica e personagens chibi em `ToonMaterial`, o ganho realista é uma
imagem limpa e estável, não fotorrealismo.

**Os 5 próximos PRs de maior alavanca** (todos opt-in e idênticos ao padrão quando desligados):

1. **M1 + saída sRGB:** `Texture({ colorSpace })` com `SRGB8_ALPHA8`. É a base de tudo (NS §4.6).
2. **H1 → H2 → H3:** descritores de alvo, contêiner RGBA16F com fallback LDR silencioso, exposição
   e *output transform* (ACES-fit; AgX como opção nova G1) com grading depois do tonemap (NS §2.7).
3. **M2:** `gf_brdf` com GGX/Smith/Schlick-Fresnel e a variante `GF_PBR`, mais a importação glTF
   `materials: "pbr"` (M3) (NS §4.6).
4. **M4:** IBL *split-sum*, com especular pré-filtrado, irradiância (SH L2) e BRDF LUT gerada em
   código (NS §4.6).
5. **H5 + H6:** bloom *dual-filter* em RGBA16F e FXAA por padrão, MSAA 4× opcional (NS §2.7).

O primeiro item **novo**, fora de NS, que vale a pena é **G4, sombras em cascata (CSM)**. Hoje há um
único mapa ajustado à vista. Isso resolve bem a câmera tática de Highland, mas falha em cenas
abertas ou cinematográficas.

---

## 1. Estado atual (evidência)

### 1.1 Renderer e shading

| Tema | Estado | Evidência |
| --- | --- | --- |
| Backend | WebGL2 *forward*, uma passada de cor. Ordem: opacos de frente para trás, céu, transparentes de trás para frente | `WebGL3DRenderer.js:159`, `:301-336`; `RenderQueue3D.js:76-77` |
| Modelo de luz / BRDF | ◐ Lambert + **Blinn-Phong** com expoente `mix(96, 12, roughness)` e intensidade × `(1 − roughness)`. F0 = 0.04 / albedo. Sem GGX, sem Smith, sem Fresnel na luz direta, sem conservação de energia | `gf_lights.glsl:68-84`, `:78-79` |
| Luzes | ambiente + hemisfério + 1 direcional + **4 pontuais + 2 spots** por malha (era o limite da cena; SC2-09: seleção por objeto no WebGL2, ver G18). Atenuação `(1 − d/range)²`, não quadrado inverso. Unidades sem física | `gf_lights.glsl:3-4`, `:87-149`, `:113` |
| Mapas PBR | ✅ albedo, normal (com `normalScale`), roughness, AO, ORM empacotado, altura (parallax íngreme de 10 camadas), emissivo. ◐ metallic só via ORM.b ou escalar | `standard.fs.glsl:181-195`, `:201`, `:213-232`; `gf_normal.glsl:18-42` |
| Extras | triplanar e RNM (`gf_normal.glsl:11`, `:51-69`). `GFSurface` com clearcoat, "subsurface" (wrap + transmissão fake) e rim (`gf_surface.glsl:58-72`). Toon em bandas (`gf_lights.glsl:70-74`; `ToonMaterial.js`) | — |
| glTF | lê metallicRoughness/normal/occlusion/emissive. Nenhuma extensão `KHR_*` de material | `ModelLoader.js:310-313`; `ModelMeshFactory.js:86-89` |
| IBL / reflexões | ✗ IBL. `surfaceReflection` usa um **gradiente analítico** céu/horizonte × Fresnel. ◐ reflexão planar opcional em meia resolução, RGBA8. O céu (cubemap/equirect/procedural) só é desenhado, nunca amostrado como luz | `standard.fs.glsl:77-93`; `WebGL3DRenderer.js:590-612`; `Sky.js:13` |
| Espaço de cor | ✗ texturas sobem como `RGBA`/`UNSIGNED_BYTE` sem sRGB, então o albedo é tratado como linear. A saída escreve a cor iluminada direto no alvo de 8 bits | `Texture.js:108`; `standard.fs.glsl:235`; `gf_surface.glsl:78` |
| HDR / tonemap | ✗ não há alvo float nem tonemap. ◐ `ColorGrading` opt-in (exposição, lift/gamma/gain, saturação, contraste, vinheta, LUT) com **clamp [0,1]** | `ColorGrading.js:1-15`, `:61`; `WebGL3DRenderer.js:1382-1440` |
| Pós | ◐ um `ShaderMaterial` de domínio `post` (cor + profundidade, RGBA8, 1 amostra) e depois o grading. ✗ bloom, SSAO, SSR, DOF, motion blur e TAA | `WebGL3DRenderer.js:428`, `:1305-1340`, `:1343` |
| AA | MSAA do canvas (`antialias`). Com grading: MSAA 4× RGBA8 e resolve por blit. **Com `post`, perde o AA** (alvo de 1 amostra) | `WebGL3DRenderer.js:1385`, `:1415-1425`, `:1322` |
| Sombras | ◐ **1** mapa direcional `DEPTH_COMPONENT24` (1024 padrão; Highland usa 1024/2048), ortográfico, ajustado ao que a câmera vê e com tesoura. PCF 3×3 manual com `NEAREST` (sem sampler de comparação). ✗ sombras de pontual/spot, contact shadows. Cascatas e PCF Poisson/PCSS opt-in desde SC1-25 (G4/G5, só WebGL) | `WebGL3DRenderer.js:1659-1680`, `:1750-1792`, `:1854-1868`; `gf_lights.glsl:39-65` |
| Skinning | ✅ GPU LBS com paleta RGBA32F em textura (`GF_SKINNED`) e CPU como referência. O padrão do animador é `"cpu"` | `gf_deform.glsl`; `WebGL3DRenderer.js:1120`; `SkeletalAnimator.js:28` |
| Morphs | ◐ só na CPU (#50). **A GPU rejeita morphs** | `CpuMorphDeformer.js`; `GpuSkin.js:14` |
| Instancing / batching | ✅ `InstancedMesh` (matriz + cor por instância, `drawElementsInstanced`). Culling **por lote** (AABB de todas as instâncias). Highland faz o merge no jogo | `WebGL3DRenderer.js:1081`; `RenderQueue3D.js:52-66`; NS §5.1 |
| Culling / LOD | ◐ frustum AABB na CPU, por malha e por passe de sombra. ✗ LOD, oclusão. Só há `Subdivide` (subdivisão para *cima*) | `RenderQueue3D.js:52-66`; `Geometry3D.js:154` |
| Compressão de textura | ✗ sem `compressedTexImage2D` e sem KTX2. ✅ mipmaps gerados e anisotropia | `Texture.js:108-126` |
| Partículas | ◐ emissor na CPU, quads billboard numa malha dinâmica, aditivo/alpha, `depthWrite: false`. Soft particles, emissão HDR e quads `stretched` opt-in (G17, SC1-26, só WebGL). Colisão com o chão opt-in (SC2-11: `collision` `plane` ou `scene` = colisores da física por raio, `bounce`/`collisionFriction`/`collisionLife`); fumaça de pneu e faíscas ligadas ao `slip` da roda por `PropertyBinding` (`scripts/tyre-effects-check.mjs`). Chuva como malha única | `ParticleRenderer3D.js:127`, `:280`; `core/Particles/ParticleEmitter.js:253`; `RainRenderer.js` |
| Névoa / volumétricos | ◐ névoa linear/exp/exp² + névoa de altura integrada analiticamente. ✗ volumétricos, ✗ light shafts | `gf_fog.glsl:13-34` |
| Céu | ✅ passe de céu com gradiente, procedural, cubemap, equirect e shader, mais camadas (sol, lua, estrelas, nuvens 2D, faixas distantes) | `Sky.js:1-17`; `SkyLayers.js` |
| Água | ◐ `WaterMaterial` com ondulação por ruído rolado, banco/espuma por UV, estilo cachoeira, `SurfaceMaterial` com anéis de ondulação e molhado (`WetSurfaceResponse`). **Asfalto molhado (SC2-10):** `wetness`/`puddleMask`/`puddleScale` nos materiais ggx (`gf_wet`, variante GF_WET: película escurece e baixa a rugosidade; poças planas, dielétricas, rugosidade 0, espelham o IBL e a reflexão planar), `weather.wetness` do perfil alimenta materiais com `wetResponse`; gráfico vs. referência CPU 0.0052 RGB médio (SwiftShader, `scripts/wet-check.mjs`) ✗ refração, absorção por profundidade de cena, ondas com deslocamento | `standard.fs.glsl:100-179`; `WaterMaterial.js`; `WetSurfaceResponse.js:14` |
| Pele / cabelo / olhos / pano | ✗ modelos dedicados. Só o "subsurface" heurístico do `GFSurface` | `gf_surface.glsl:58-60` |
| GI | ✗. Só ambiente constante e hemisfério | `gf_lights.glsl:88-92` |
| WebGPU | piloto opt-in: malhas opacas, **sem textura, sem luz**. As features PBR/HDR/culling vivem nos exemplos (#49) | `src/webgpu/index.js:21`; Demos `examples/mesh-studio-3d`, `hdr-studio-3d` |
| Medição | ✅ `RenderProfiler` (passes, CPU, GPU via `EXT_disjoint_timer_query_webgl2`, *ledger*) e o fixture Arcanist com tolerâncias | `RenderProfiler.js:13`, `:40`; Demos `examples/arcanist-arena-3d/fixture.json:23-29` |

### 1.2 Tempos medidos até agora (RTX 3060, driver 617.42, 1080p, ANGLE/D3D11)

| Carga (fonte) | Métrica p50 / p95 | WebGL2 | WebGPU |
| --- | --- | ---: | ---: |
| Arcanist arena, 1 personagem, sombra (`arcanist-arena/README.md:136-142`) | GPU por frame | 3.524 / 3.878 ms | 3.580 / 3.695 ms |
| | CPU pose + skinning **na CPU** | 3.8 / 4.0 ms | 3.7 / 3.9 ms |
| | CPU de submissão | 0.6 / 0.8 ms | 0.5 / 0.6 ms |
| | draws | 154 / 191 | 155 / 191 |
| Mesh Studio swarm, 4.096 instâncias (`mesh-studio/README.md:28-34`) | GPU | 3.711 / 4.022 ms | 3.801 → **1.136** ms com culling + LOD na GPU (−70,1%) |
| Mesh Studio PBR 4K + HDR env (`mesh-studio/README.md:68-75`) | GPU, swarm de 384 | 1.111 / 1.413 ms | 1.081 / 1.158 ms |
| HDR Studio, *ray-traced* em tela cheia (`hdr-studio/README.md`) | GPU por draw | 1.869 / 1.915 ms | 1.999 / 2.040 ms |
| Highland | — | **Nenhum tempo de frame registrado no repo.** Só limiares: p95 lento > 33.4 ms, rápido < 14 ms (`HT3D src/data/GraphicsPresets.js:62-64`); seleção de personagem p95 ≤ 16.7 ms (`HT3D docs/proposals/CHARACTER-SELECT.md:281`) | — |

Esses números mostram três coisas:

- A GPU tem folga: cerca de 3.5 ms de 16.67 ms.
- O gargalo atual de personagem é a **CPU** (pose + skinning), o que justifica D1/D3/D4.
- Ainda não há linha de base de Highland em GPU real (pré-requisito P0 de NS).

### 1.3 O que Highland usa de fato

| Recurso | Uso | Evidência (HT3D) |
| --- | --- | --- |
| Câmera | **Ortográfica** (tática). DOF, SSR e motion blur valem pouco | `src/levels/HighlandLevel.js:223` |
| Materiais | `surface` domina (≈ 9.9 mil ocorrências em `scenes/`, contra 328 `toon`, 246 `standard`, 81 `shader`, 21 `water`). Unidades em `ToonMaterial` | `git grep '"type": "surface"'`; `src/components/UnitVisual.js:49`, `:125` |
| Personagens | GPU skinning, rig KayKit de 23 juntas, 12k tris e textura de 1024². Materiais de **paleta** recoloridos (texels cinza) | `UnitVisual.js:144`; `art-src/characters/PIPELINE.md:69`, `:76` |
| Sombras | 1 direcional, 1024 (médio) ou 2048 (alto), desligada no baixo | `src/data/GameSettings.js:203-204` |
| Grading | Em todo `.gfenv` a partir da qualidade 1 | `environments/hearthvale.gfenv.json` (`grading`) |
| Batching | Merges e `InstancedMesh` no jogo | `src/rendering/DressingBatches.js:249`; `FlowerBeds.js:110-113` |
| Não usa | `SetPostProcess`, reflexão planar, morphs | `git grep` sem resultados em `src/` |

**Consequência:** para Highland, GGX quase não muda o toon (bandas só no difuso,
`gf_lights.glsl:70-74`). O ganho vem de sRGB, HDR, tonemap, bloom, AA estável, AO e uma
iluminação ambiente melhor (IBL difusa/SH), mais a água e as superfícies `surface`.

---

## 2. Matriz de gap

Colunas: **Gap** = nenhum / pequeno / médio / grande. **Esf.** = esforço para chegar a um nível
"bom o bastante" no browser, não para igualar o AAA. **API:** GL2 = viável em WebGL2; GPU = exige
ou se beneficia muito de WebGPU. **HT** = valor para Highland Tactics (alto / médio / baixo).

| Feature | GameForgeJS hoje | MK1 (2023, UE4) | GTA V (2015 PC / Enhanced) | Gap | Esf. | API | HT |
| --- | --- | --- | --- | --- | :-: | :-: | :-: |
| BRDF direta | Blinn-Phong heurístico | GGX/Smith/Schlick do UE4 (padrão do engine) | Microfacetada provável (?) | grande | M | GL2 | médio |
| Mapas PBR | albedo/N/R/AO/ORM/H/E; decals projetados opt-in (AAA-06, só WebGL: albedo, normal, rugosidade/metálico/emissivo antes da luz) | completos + máscaras/camadas + decals (DBuffer do UE4) | completos + decals | pequeno | S | GL2 | médio |
| Espaço de cor sRGB → linear | ✗ | ✅ | ✅ | grande | S | GL2 | **alto** |
| Alvo HDR + tonemap | ✗ (clamp no grading) | ✅ filmic/ACES do UE4 (inf.) | ✅ HDR + tonemap (Courrèges p.1) | grande | M | GL2 (ext.) | **alto** |
| Exposição / adaptação do olho | grading manual | ✅ auto-exposure UE4 (inf.) | ✅ luminância média → adaptação (Courrèges p.1) | médio | S | GL2 | baixo |
| IBL especular + difusa | ✗ (gradiente analítico) | ✅ reflection captures + sky light (inf.) | ✅ cubemap de ambiente por frame → paraboloide (Courrèges p.2) | grande | M/L | GL2 | **alto** (difusa) |
| Probes locais (reflexão/irradiância) | ✗ | ✅ (inf.) | ✅ (inf.) | grande | M | GL2 | médio |
| SSR | ✗ | ✅ SSR do UE4 (inf.) | ◐ (?) | grande | M | GL2 | baixo (ortho) |
| Reflexão planar | ✅ meia resolução, RGBA8 | por palco (?) | ✅ água (Courrèges p.2) | pequeno | S | GL2 | médio |
| Sombra direcional | 1 mapa ajustado, PCF 3×3 | CSM + sombras por objeto (inf.) | **CSM de 4 cascatas** (Courrèges; igual no RDR2) | médio | M | GL2 | médio |
| Sombras suaves | ✗ | ✅ (inf.) | ✅ PC: NVIDIA PCSS / AMD CHS (guia NVIDIA) | médio | M | GL2 | baixo |
| Sombras de luz local | ✗ | ✅ | ✅ | grande | M | GL2 | médio (tochas) |
| Contact shadows | ✗ | ✅ recurso UE4 (inf.) | ✗/(?) | médio | S/M | GL2 | médio |
| SSAO / GTAO | GTAO em meia resolução, só no ambiente (G7, opt-in, WebGL2) | ✅ (inf.) | ✅ SSAO (opção no PC) | grande | M | GL2 | **alto** |
| GI | ambiente + hemisfério | lightmaps/volumetric lightmap; **sem Lumen** (UE4) | pré-computado (?); Enhanced PC 2025: **RTGI** | grande | L–XL | GL2 baked / GPU | médio |
| Muitas luzes | 4 pontuais + 2 spots **por malha**, escolhidas na CPU entre todas as luzes da cena (SC2-09, WebGL2) | deferred, dezenas | deferred, centenas (Courrèges p.1) | médio | L | GPU (clustered) | baixo |
| Bloom | ✗ | ✅ | ✅ (Courrèges p.3) | grande | M | GL2 | **alto** (VFX) |
| AA | FXAA (padrão), MSAA 4× e TAA opt-in (AAA-07, só WebGL) | TAA/TAAU + res. dinâmica (DF) | FXAA, MSAA, TXAA (guia NVIDIA); Enhanced: DLSS/FSR | médio | S (FXAA) / L (TAA) | GL2 | **alto** |
| DOF / motion blur | ✗ | ✅ cinematográfico (fatalities) | ✅ bokeh DOF, MB (Courrèges p.3) | grande | M cada | GL2 | baixo |
| Lens flare / efeitos de lente | ✗ | ✅ | ✅ (Courrèges p.3) | médio | S | GL2 | baixo |
| Grading / LUT | ✅ | ✅ | ✅ | nenhum | — | GL2 | ✅ já usado |
| Skinning GPU | ✅ LBS | ✅ (+ dual quat./correctives) (inf.) | ✅ | pequeno | — | GL2 | ✅ |
| Morphs na GPU | ✗ (CPU) | ✅ rigs faciais densos | ✅ | grande | M/L | GL2 | médio (piscar, expressões) |
| Pele (SSS) | wrap heurístico | ✅ Subsurface Profile UE4 (inf.) | ◐ (?) | grande | M | GL2 | baixo (chibi) |
| Cabelo | ✗ | cards (provável) (?) | cards | grande | M | GL2 | médio (silhueta) |
| Olhos | ✗ | ✅ shading de olho UE4 (inf.) | ◐ | grande | S/M | GL2 | médio (close-ups) |
| Pano (sheen / sim.) | ✗ | sim. de pano (?) | sim. parcial | grande | M (sheen) / XL (sim.) | GL2 / GPU | baixo |
| Partículas | CPU billboards | GPU (Cascade/Niagara) (inf.) | CPU+GPU | médio | M (GL2) / L (compute) | GPU p/ escala | médio |
| Soft particles / emissão HDR | ✅ opt-in (SC1-26, só WebGL) | ✅ | ✅ | médio | S | GL2 | **alto** (magias) |
| Névoa | linear/exp + altura; volumétrica *raymarched* com light shafts (G15, opt-in, WebGL2) | volumetric fog UE4 (inf.) | névoa + light shafts (?) | médio | S/M | GL2 | médio |
| Volumétricos | ✗ | ✅ (inf.) | ✅ nuvens/shafts (?) | grande | L | GPU (froxels) | baixo |
| Água | ruído + planar | por palco | pass dedicado com reflexão + ondas (Courrèges p.2) | médio | M | GL2 | médio |
| Céu / atmosfera | procedural + camadas | skybox/HDRI por palco | céu + nuvens dinâmicas | pequeno | S | GL2 | ✅ |
| Instancing / batching | ✅ (culling por lote; por instância na CPU, opt-in, SC1-12) | ✅ | ✅ | pequeno | S/M (I1–I2) | GL2 | médio |
| Vegetação densa | ✅ opt-in (AAA-04, só WebGL): `FoliageMaterial` (vento tronco / galho / folha, translucidez, alpha-to-coverage ou hashed alpha) e `Grass3D` (grama em chunks com LOD) | vento de folhagem do UE4 (SpeedTree), grama instanciada (inf.) | vento em vértice, grama densa por instancing (?) | pequeno | M | GL2 | médio |
| Terreno em camadas | ✅ opt-in (AAA-05, só WebGL): regras por inclinação / altura / orientação / ruído sobre o splat pintado, *blend* por altura, triplanar, hex-tiling, *fade* de detalhe | camadas de *landscape* do UE4 (inf.) | camadas de terreno com *blend* (?) | pequeno | M | GL2 | médio |
| LOD | ✅ instâncias: por tamanho na tela com histerese (SC1-12) | ✅ | ✅ cadeias longas (Courrèges p.2) | médio | M (I3) | GL2 | médio |
| Oclusão | ✗ | ✅ (inf.) | ✅ (?) | grande | L | GPU (Hi-Z) | baixo |
| Compressão / streaming | ✗ | ✅ BCn + streaming | ✅ BCn + streaming | grande | M (M5) | GL2 (ext.) | médio |
| Upscaling (TSR/DLSS/FSR) | `pixelRatio` bilinear | TAAU / res. dinâmica (DF) | Enhanced: DLSS/FSR | grande | L | GL2/GPU | baixo |
| Ray tracing | ✗ | ✗ (inf.) | Enhanced PS5/XSX 2022: reflexões RT. PC 2025: sombras, reflexões, AO e GI RT | grande | — | **inviável** (sem RT no WebGPU) | — |

**Fontes da matriz:**

- **MK1 em UE4:** a apresentação da NetherRealm na GDC citada em `RENDERING-HANDOFF.md:7-9`. Lumen
  é recurso do UE5, então **não** está presente no MK1. É uma inferência forte pela versão do
  engine, sem declaração explícita da NetherRealm que eu tenha encontrado.
- **MK1, 60 fps e resolução dinâmica:** Digital Foundry (PS5/Series e Switch a 720–756p). A
  resolução exata no PS5 está **(?)**.
- **GTA V:** Adrian Courrèges, "GTA V – Graphics Study", partes 1–3 (2015):
  - G-buffer de 5 MRTs;
  - HDR com adaptação, bloom e AA no fim da cadeia;
  - LOD e reflexões na parte 2; DOF, lente e MB na parte 3.
- **4 cascatas de 1024²:** confirmadas indiretamente pelo estudo do RDR2 ("praticamente igual ao
  GTA5"). O valor exato para GTA V está **(?)**.
- **Opções de PC** (PCSS/CHS, TXAA, MSAA, FXAA): guia de gráficos e desempenho de GTA V da NVIDIA.
- **Enhanced:** anúncios da Rockstar (RT nos consoles em 2022; RTGI/RTAO/sombras/reflexões RT e
  DLSS/FSR no PC em 2025).

---

## 3. O teto realista no browser

### 3.1 WebGL2 × WebGPU

| Capacidade | WebGL2 | WebGPU | Impacto |
| --- | --- | --- | --- |
| Render em float (RGBA16F) | só com `EXT_color_buffer_float`/`_half_float` (amplo no desktop) | core | HDR viável nos dois, com fallback LDR em GL2 |
| MSAA amostrável | não (resolve só por blit) | sim | Tonemap-aware resolve só em WebGPU. Em GL2: FXAA, ou MSAA + blit |
| MRT / G-buffer | sim (`drawBuffers`) | sim | Normais/velocidade para SSAO/TAA são viáveis em GL2 |
| Texturas 3D / arrays | sim | sim | CSM em `TEXTURE_2D_ARRAY` e LUT 3D em GL2 |
| Compute / storage / indirect | **não** | sim | Clustered lighting, culling na GPU, partículas em massa, froxels: WebGPU |
| Timestamps GPU | extensão, muitas vezes ausente | `timestamp-query` (feature) | Medir exige GPU real (NS §0) |
| Compressão | `WEBGL_compressed_texture_s3tc/bptc/astc/etc` conforme o dispositivo | `texture-compression-bc/astc/etc2` | KTX2 sem supercompressão (M5) em ambos |
| Ray tracing, mesh shaders, bindless | não | **não** (2026; propostas apenas) (?) | RTGI/RT reflections do GTA V Enhanced e Nanite-like ficam fora |

**Conclusão:** tudo das Fases 1–4 cabe em **WebGL2**: PBR, IBL, HDR, bloom, FXAA/TAA, CSM, PCSS,
SSAO/GTAO, SSS, cabelo em cards, probes baked, SSR e névoa volumétrica raymarched. A Fase 5 é
onde o WebGPU vira requisito: escala (milhares de luzes, partículas, instâncias) e volumétricos
eficientes.

### 3.2 Orçamento de GPU (1080p, 60 Hz)

Sobre 16.67 ms, reserve ~2–3 ms para o browser (composição) e a CPU do jogo. A GPU fica com **≤ 10 ms** no
RTX 3060 (alvo "alto") e um orçamento proporcional em GPU integrada. A fração de 3–5× mais lenta
é **(est.)** e exige a medição P0.

| Bloco | Custo alvo no RTX 3060 (est.) | Observação |
| --- | ---: | --- |
| Cena opaca (hoje, Arcanist) | 3.5 ms | medido |
| PBR GGX + IBL split-sum | +0.3–0.6 ms | 3 fetches extras por pixel |
| HDR RGBA16F + tonemap fundido ao grading | +0.2–0.4 ms | NS §2.4: +5 GiB/s com MSAA; ~0 sem |
| Bloom (mip chain em meia resolução) | +0.3–0.6 ms | H5 mede o p95 |
| FXAA / TAA | +0.2–0.5 / +0.4–0.8 ms | TAA precisa de vetores de movimento |
| CSM 3 cascatas + PCF/PCSS | +0.6–1.5 ms | domina com muitos draws (sombra = draws × cascatas) |
| GTAO em meia resolução + blur | +0.6–1.2 ms | G7 feito; p95 no RTX pendente (escopo `ao` do RenderProfiler) |
| SSS separável (só pixels de pele) | +0.3–0.6 ms | |
| SSR (meia resolução) | +0.8–1.5 ms | |
| Névoa volumétrica | +1–2 ms (GL2) / +0.5–1 ms (froxel GPU) | G15 feito; p95 no RTX pendente (escopo `volumetric` do RenderProfiler) |
| **Total "alto"** | **≈ 8–11 ms** | cabe com folga mínima. Em GPU integrada: presets |

### 3.3 O que uma equipe pequena não vai igualar

| Fator | MK1 / GTA V | GameForgeJS / Highland |
| --- | --- | --- |
| Personagens | scan 3D, captura facial 4D, mocap, rigs com centenas de blend shapes e correctives, texturas 4K–8K por região (inf.) | KayKit 23 juntas, 12k tris, 1024², paleta cinza (`PIPELINE.md:69-76`) |
| Materiais | bibliotecas escaneadas, *shaders* em camadas autorados por artistas técnicos | presets procedurais (`SurfaceMaterial`) |
| Iluminação | artistas de luz por palco/cena, bake offline de horas | perfil `.gfenv` com poucos parâmetros |
| Equipe e tempo | centenas de pessoas por anos | 1 dono + agentes |
| Distribuição | instalação de dezenas a centenas de GB | download no browser: orçamento de MBs, primeira carga rápida |

**Honestidade:** com os PRs das Fases 1–3 o renderer chega a um nível "AA indie de 2018–2020" em
formação de imagem. A distância restante para MK1 é **≈ 70% conteúdo**, não tecnologia. Para
Highland, o alvo certo é um estilizado de alta qualidade, como o *look* de jogos táticos chibi
modernos (luz suave, bloom nos feitiços, AO, sombras estáveis, AA limpo), não pele SSS e cabelo
por fio.

---

## 4. Roadmap

**Regras herdadas de NS:**

- Tudo é **opt-in**. Com a opção desligada, a saída fica pixel-idêntica, com os mesmos bytes e os
  mesmos recursos.
- Gate de mudança em shader compartilhado: **hash exato**.
- Gates de imagem: o fixture Arcanist (`fixture.json:27-28`) com **paridade ≤ 0.01 de RGB médio e
  ≤ 0.01% de pixels > 3 níveis**, e **baseline ≤ 0.05 / 0.05%**.
- "Gráfico de material" = grade de esferas gerada em código (rugosidade × metálico).
- Custos em **ms no RTX 3060 a 1080p (est.)**. Cada PR registra o p95 real com `RenderProfiler`.
- Coluna **NS**: ✔ = já planejado (não duplicar; o ID é o de NS); **novo** = proposto aqui.

### Fase 0 (pré-requisito, NS §0)

Rodar o fixture e o `HT3D tools/perf/profile-draws.cjs` no RTX 3060 e numa GPU integrada, e guardar
os `report.json` como baseline. Sem isso nenhum custo abaixo é verificável.

### Fase 1: PBR e HDR corretos

| ID | Item (tamanho de PR) | NS | Esf. | Aceite | ms |
| --- | --- | :-: | :-: | --- | ---: |
| H1 | Unidades de luz (`unit: "legacy" \| "linear"`) e descritores de alvo `{format, samples, scale, colorSpace}` | ✔ §2.7 | S/M | padrão com hash idêntico; *ledger* lista os alvos nomeados | 0 |
| M1 | `Texture({ colorSpace: "srgb" })` com `SRGB8_ALPHA8`, mips explícitos | ✔ §4.6 | S | rampa sRGB decodifica a ≤ 1 nível do analítico; padrão idêntico | 0 |
| H2 | `WebGL3DRenderer({ hdr: true })`: RGBA16F (MSAA opcional), *fallback* LDR silencioso, `stats.hdr` | ✔ §2.7 | M | modo contêiner ≤ 0.01 / 0.01% contra HDR desligado; *fallback* testado com `getExtension → null` | +0.1–0.3 |
| H3 | `exposure` e `outputTransform: "aces-fit-gamma22" \| "aces-fit-srgb" \| "none"`; grading **depois** do tonemap, fundido num passe | ✔ §2.7 | M | gráfico de material e dois frames Arcanist ≤ 0.05 / 0.05% contra a curva do #49; % de canais em 255 no frame *cast* ≤ piloto | +0.1 |
| G1 | `outputTransform: "agx"` (AgX base + *punchy*), LUT 3D gerada em código | novo | S | rampa HDR 0–16 monotônica por canal; sem *hue shift* > 2° em primárias saturadas (medido em OkLab) | ≈0 |
| G2 | Falloff físico opcional (quadrado inverso com janela suave, estilo UE4) com `unit: "linear"` | novo (estende H1) | S | luz a d e 2d: razão 4 ± 1%; legado idêntico | 0 |
| M2 | `gf_brdf.glsl` (GGX, Smith height-correlated, Schlick, compensação multiespalhamento opcional) + variante `GF_PBR` | ✔ §4.6 | M | gráfico de material contra a expressão do Mesh Studio ≤ 0.05 / 0.05%; teste de forno branco: esfera rugosidade 1, metálico 1, ambiente branco = 1 ± 3% | +0.1–0.3 |
| M3 | glTF `materials: "pbr"` (cor-espaço por mapa, `brdf: "ggx"`); `KHR_materials_emissive_strength` e `KHR_texture_transform` | ✔ §4.6 (+ KHR novo) | S | glTF gerado com fatores conhecidos reproduz o gráfico; importação padrão idêntica | 0 |
| M4 | IBL *split-sum*: RGBE → cubemap, especular pré-filtrado (GGX importance sampling, ~6 mips), irradiância SH L2, BRDF LUT 2D gerada na carga | ✔ §4.6 | M/L | hdr-studio via engine ≤ 0.05 de RGB médio; forno branco do IBL ±3%; pré-filtro ≤ 50 ms na carga | +0.2–0.4 |
| G3 | IBL a partir do **céu procedural** de `.gfenv` (captura do passe de céu em cubemap de 64–128 px quando o perfil muda) | novo | S/M | Highland: ambiente difuso segue o céu; custo de recaptura ≤ 2 ms, só na mudança | 0 por frame |
| H5 | Bloom *dual-filter* (Kawase/COD) em RGBA16F, limiar suave, intensidade. **Feito (SC1-21, só WebGL):** `bloom` / `renderer.bloom` / `settings.render.bloom` (`threshold`, `knee`, `intensity`, `radius`, `levels`), cadeia COD (pré-filtro de 13 *taps* com média de Karis, *tent* 3×3 na subida) em linear depois dos transparentes e antes do tonemap; fallback LDR definido (mesma cadeia no quadro de 8 bits, limiar < 1); `scripts/bloom-fxaa-check.mjs` compara com uma referência em CPU (≤ 1 nível). **Falta a paridade WebGPU** (o backend WebGPU não tem HDR nem pós) | ✔ §2.7 | M | desligado idêntico; frame *cast* com motas emissivas mostra bloom dentro da paridade nos dois backends | +0.3–0.6 |
| H6 | `aa: "fxaa" \| "msaa" \| "none"`, FXAA por padrão (decisão do dono); corrigir a perda de AA com `post`. **Feito (SC1-22, só WebGL, opt-in):** `renderer.aa` / `settings.render.aa`; `"msaa"` multiamostra os alvos HDR, `post` e de grading (gêmeo 4× resolvido com cor e profundidade), o que corrige a perda de AA com `post` e com HDR; `"fxaa"` é FXAA 3.11 *quality* no LDR como último passe. **FXAA é o padrão desde #113:** `aa` omitido = `"fxaa"` no construtor, em `Level3D`/`module3D()` e no schema (`SceneRenderSettings.Defaults().aa`); `antialias: false` sem `aa` = `"none"` (quadro de antes); `aa: null` = caminho anterior ao H6 (ver `hdr-output.md`). **Falta a paridade WebGPU** | ✔ §2.7 | S/M | frames wide e cast passam na paridade; pixels > 3 em bordas reportados | +0.2–0.5 |
| G4a | **TAA** (opcional): buffer de velocidade (MRT; skin/morph/instancing com matriz anterior), *jitter* Halton, *clamp* de vizinhança YCoCg. **Feito (AAA-07, só WebGL, opt-in):** `aa: "taa"` (construtor, `renderer.aa`, `settings.render.aa`; FXAA continua padrão) com `renderer.taa` / `settings.render.taa` (`TAA_FIELDS`: `blend` 0,1, `motionBlend` 0,5, `sharpness` 0,25, `samples` 8, `effects` true). O passe principal e os pré-passes de AO / SSR usam a projeção deslocada pela amostra Halton(2, 3) do quadro (sombra, probes, reflexão planar, culling e o LOD da grama não; a câmera volta sem *jitter* depois do `Render`). **Velocidade num passe separado, não MRT:** MRT faria todo programa do passe principal (variantes, ShaderMaterials, água, céu, partículas) escrever um 2º alvo em resolução cheia, e um ShaderMaterial não tem velocidade a escrever; aqui o movimento da câmera de tudo que é estático sai da profundidade (um *blit* para a cópia G16 e um passe de tela cheia que a reprojeta com a câmera anterior) e só o que **se moveu** é desenhado de novo: matriz de mundo mudada, `GpuSkin` com pose nova (a paleta anterior fica por skin), geometria deformada na CPU (skin na CPU, morphs: as posições substituídas são copiadas na GPU antes do *upload*), `InstancedMesh` com matrizes novas (idem) e vento (`wind`, `FoliageMaterial`, `Grass3D`) com o relógio do quadro anterior; o programa é o estágio de vértice padrão com a variante da malha rodado duas vezes (estado anterior, depois o atual: `VelocityVertex`), e só fica o fragmento sobre a superfície visível (profundidade de vista a 1% da cópia), sem encher outro *depth buffer*. Alvo RGBA16F: rg = movimento em UV sem o *jitter*, b = profundidade de vista anterior da superfície. *Resolve* (dois históricos RGBA16F, antes do bloom e do *tonemap*; no LDR, sobre o quadro de 8 bits desenhado fora da tela): quadro atual no centro do pixel (as 9 amostras com *jitter* pesadas por um núcleo tipo Blackman-Harris), histórico por Catmull-Rom de 5 *taps* na posição da velocidade da superfície mais próxima do 3×3, *variance clip* (Salvi) dentro da caixa min / max em YCoCg (1,25 σ parado → 0,75 σ a 2 px/quadro), peso 1 / (1 + luma) no HDR, peso do quadro novo `blend` → `motionBlend` a 4 px/quadro (mistura pesada pela velocidade), desoclusão unilateral (os 4 texels do histórico 3–8% mais próximos do que a superfície estava; um texel mais distante é superfície fina, não oclusor) e fora da tela recomeçam do quadro atual; saída com *sharpen* tipo CAS (5 *taps*, preso ao intervalo dos *taps*, sem halo), o histórico não é afiado. Com `effects`, GTAO (rotação de fatia / passo), SSR (jitter da marcha) e névoa volumétrica (jitter do segmento) giram o ruído por quadro (passo da razão áurea, `uTaaNoise` numa cópia `:taa` do programa). TAA substitui FXAA e MSAA (quadro de 1 amostra; o recorte da `FoliageMaterial` usa *hashed alpha*); sem `EXT_color_buffer_float` cai para FXAA (`stats.aa`). `stats.taa` (`active`, `reset`, `moving`, `jitter`), escopo `taa` no RenderProfiler, alvos `taaHistory` e `taaVelocity`; `renderer.ResetTaaHistory()` (corte de câmera; também recomeça com outra câmera, outro tamanho ou outro estado HDR). Uniformes `uTaa*` / `uVel*` (gf_lights intacto). `scripts/taa-check.mjs`, `test/taa.test.mjs`. **Limites:** transparentes (partículas) levam o movimento do que está atrás; ShaderMaterial com vértice próprio só move com a matriz de mundo; matrizes de instância de `InstancedMesh` com `cullInstances` / `lod` são tomadas como paradas; esferas de interação da grama sem estado anterior; uma câmera por renderer. **Falta a paridade WebGPU** | novo (NS adiou) | L | sem *ghosting*: trilha de câmera do fixture com erro temporal ≤ 0.05 contra referência 16× SSAA; FXAA continua padrão. **Medido** (`scripts/taa-check.mjs`, SwiftShader, 1280×720): `aa` inalterado = *hash* do master (LDR + FXAA, HDR + bloom + FXAA, MSAA, `ao`, rua com SSR + volumétrico + AO + bloom, com `--baseline`); os `taa` não mudam nenhuma chamada GL nos outros modos (`test/taa.test.mjs`). **Trilha de câmera** no prado (grama, árvores `FoliageMaterial`, vento a 1/60 s por quadro, *dolly* 2 cm + giro 0,002 rad por quadro, 16 quadros de aquecimento), erro temporal nas bordas (média de \|ΔL − ΔL_ref\|, a medida do AAA-04) contra 16× SSAA (4×4, a 640×360): **0,048** (FXAA 0,055; sem *sharpen* 0,050). **Grama contra o céu** (a medida do AAA-04, *dolly* 2 cm, referência 2×2): *flicker* da silhueta **0,049** contra **0,070** do FXAA na mesma execução (0,063 no AAA-04), todas as bordas 0,039 / 0,041. **Rastro:** caixa a 6 px/quadro (matriz de mundo, instância, posições na CPU) que para: 0 px fora da silhueta (diferença > 0,1 contra a referência 16× do próprio quadro) nos 8 quadros depois da parada, ≤ 1 px em movimento. **Efeitos** (câmera parada, 16 quadros, contra referência convergida, só os pixels que o efeito muda): SSR na rua molhada rasante 0,0028 com TAA contra 0,067 com FXAA (SSR a 16 passos + TAA 0,010); GTAO 0,0049 → **0,0035** com o ruído girando (−29%; FXAA 0,0055; GTAO "low" sem ganho: 0,0094 / 0,0099); névoa volumétrica já sai lisa dos *blurs* (0,0001 nos dois). Parado: variação média por quadro 0,0021 (LDR). **p95 no RTX 3060 pendente** (medição do dono) | +0.4–0.8; AAA-07 (SwiftShader, só relativo, 1280×720, câmera andando e relógio correndo): prado com vento 467 → 810 ms (+74%: a grama e as árvores com vento passam de novo no passe de velocidade), pátio + AO 155 → 261 ms (+68%), rua HDR + bloom + SSR 253 → 373 ms (+48%; nada se move: *blit*, velocidade de câmera, *resolve* e saída) |

### Fase 2: sombras e AO

| ID | Item | NS | Esf. | Aceite | ms |
| --- | --- | :-: | :-: | --- | ---: |
| H4 | `sampler2DShadow` (comparação + `LINEAR` = PCF 2×2 por fetch), definição de PCF compartilhada GLSL/WGSL. **Ainda não feito:** G4/G5 (SC1-25) comparam a profundidade à mão (`NEAREST`, `texture().r`) com viés de plano do receptor; trocar para comparação por hardware fica para H4 | ✔ §2.7 | M | paridade ≤ 0.01 / 0.01% em todas as capturas, wide incluído | −0.1 |
| G4 | **CSM**: 2–4 cascatas em `TEXTURE_2D_ARRAY`, splits log/linear (λ), *texel snapping*, *blend* entre cascatas, culling por cascata. O ajuste atual vira o caso de 1 cascata. **Feito (SC1-25, só WebGL, opt-in):** `DirectionalLight` / `LightSchema` `shadowCascades` (1–4), `shadowCascadeSplit` (λ, 0.75), `shadowCascadeBlend` (0.1); esfera envolvente de cada fatia calculada só dos parâmetros da câmera (raio invariante a rotação/translação), origem presa ao texel, uma camada `DEPTH_COMPONENT24` por cascata (alvo `shadowCascades` no ledger), casters culled por cascata, variante `GF_SHADOW_CSM`. `shadowCascades: 1` = hash idêntico (o programa padrão não muda). Medido em `scripts/shadow-check.mjs` (SwiftShader, 1280×720, vale de 200 m, 4 × 2048²): sem *shimmer* (2 quadros parados idênticos); degrau de luminância nas divisões ≤ o das linhas vizinhas; densidade ≤ 2 px/texel de 5 m a 200 m com λ 0.75 (10 px/texel a 1 m) e de 2 m em diante com λ 0.95, exceto logo após o início das cascatas 2 e 3 (2.7 e 3.0): **o aceite "todas as distâncias" não é atingido** com 4 × 2048²; 64 MiB; custo +47 ms com 4 cascatas contra +16 ms do mapa único (software). **Ajuste à profundidade visível (#84, opt-in):** `shadowCascadeFit: "visible"` (padrão `"sphere"` = quadros idênticos ao master, também com cascatas) divide só a faixa de profundidade que as malhas visíveis cobrem (`RenderQueue3D.DepthRange`: AABBs recortadas ao frustum, por quadro, em passos de 1/8 de oitava; no vale 4.88 m → 200 m, o chão sob a última linha está a 4.89 m) e encaixa cada cascata na parte visível da sua fatia (faixa de altura e limites das malhas visíveis + banda de *blend* + alcance do filtro), em passos de 1/64 da caixa da esfera, nunca maior, origem presa ao texel. Densidade máxima de 4.88 m a 200 m (amostras de 0.5 a 200 m e logo após cada divisão): λ 0.9 → 1.75, **λ 0.95 → 1.52**, λ 1 → 1.35 px/texel (≤ 2 ✔); λ 0.75 → 2.18 (5 m); a esfera dá 2.50 (λ 0.75) e 4.23 (λ 0.95) na mesma faixa. Abaixo de 4.88 m não há superfície para sombrear. Sem *shimmer*: quadros parados idênticos; caminhando 1.6 m (32 passos) a grade fica presa ao mundo (0 deslizes) e o ajuste muda de degrau 3 vezes (uma esfera se aproxima: troca inteira de tamanho, não tremulação); girando 3° (12 passos) muda 1 vez. Divisões sem costura (degrau igual ao da mesma linha com a divisão em outro lugar). Custo: `DepthRange` 0.4–1.0 ms (226 malhas, CPU) e +50 ms com 4 cascatas visíveis contra +42.5 ms com a esfera (software). O pior caso cresce com (distância / superfície mais próxima)^(1/4): uma superfície a 1 m pede mais resolução ou mais cascatas. **Falta a paridade WebGPU** | novo | M/L | 1 cascata = hash idêntico ao atual; cena de 200 m: densidade de texel na tela ≤ 2 px/texel em todas as distâncias; sem *shimmer* (diferença frame a frame ≤ 0.01 com câmera parada e sol fixo) | +0.6–1.5 |
| G5 | Filtro: PCF Poisson rotacionado (12–16 taps) e **PCSS** opcional (busca de bloqueador + penumbra variável). **Feito (SC1-25, só WebGL, opt-in):** `shadowFilter: "pcf3x3" (padrão) \| "poisson" \| "pcss"`, `shadowRadius` (texels, 1.5), `shadowLightAngle` (rad, 0.02); 16 taps Poisson girados por pixel (*interleaved gradient noise*), PCSS com busca de 16 taps e penumbra = distância × tan(ângulo/2), ambos limitados a 32 texels; viés de plano do receptor (sem acne até 85° no teste). Teste de haste (0.54/1.04/2.04 m, ângulo 0.1 e 0.2 rad): largura/altura dentro de 7.8% da média. Variantes `GF_SHADOW_POISSON` / `GF_SHADOW_PCSS` derivadas do código (`ShadowVariant.js`, `gf_shadow.glsl`), o programa padrão não muda. **Falta a paridade WebGPU** | novo | M | penumbra cresce linearmente com a distância bloqueador–receptor (teste de haste a 3 alturas, ±10%) | +0.3–1.0 |
| G6 | Sombras de spot (atlas 2D) e pontual (cubemap ou dual-paraboloide), limitadas a N por frame por prioridade | novo | M | tocha de Highland projeta sombra; desligado idêntico; draws extras reportados por passe | +0.3–1.0 por luz |
| H7 | Contact shadows em espaço de tela (raio curto contra a profundidade) | ✔ §2.7 | M | contato visível nos pés e no cajado do Arcanist; p95 ≤ orçamento acordado | +0.2–0.5 |
| G7 | **GTAO** (ou SSAO HBAO-lite) em meia resolução com *upsample* bilateral, aplicado só ao ambiente/IBL (não à luz direta). Exige normais: MRT no passe de cor ou um pré-passe de normal. **Feito (AAA-01, só WebGL, opt-in):** `ao` / `renderer.ao` / `settings.render.ao` (`enabled`, `intensity` (expoente da visibilidade, 1 = físico), `radius` (unidades do mundo, 1), `falloff` (fração final do raio, 0.6), `quality` `"low"` 2×4 / `"medium"` 3×6 / `"high"` 4×8 fatias × passos); o schema leva `AO_FIELDS`, então `Level3D`/`module3D()` e o Editor o mostram como o `bloom`. **Pré-passe de normal, não MRT:** MRT faria todo programa do quadro (variantes, ShaderMaterials, água, céu) escrever uma 2ª saída em resolução cheia e o termo ambiente não se separa depois do sombreamento (o LDR já sai com clamp e névoa); o pré-passe custa um passe de vértices dos opacos e ¼ dos fragmentos (meia resolução, vertex padrão com skin/instancing/vento, alpha test), normal octaédrica 16 bits + `DEPTH_COMPONENT32F`, e o AO fica pronto **antes** do passe de cor. GTAO (Jimenez 2016, integração do XeGTAO) com fatias uniformes em torno de V e padrão Bayer 4×4, denoise 5×5 pesado pela distância ao plano tangente, e o *upsample* bilateral conjunto (4 texels, peso gaussiano da diferença de profundidade) dentro da variante `GF_GTAO` dos programas iluminados, que multiplica o `ao` de `gfLighting`/`gfLightingPbr` (ambiente, hemisfério e IBL; luz direta intocada); só malhas opacas iluminadas do passe principal (não transparentes, unlit, celestial nem a reflexão planar). Escopo `ao` no RenderProfiler (`stats.passes.ao`, GPU timer) e alvo `ao` no *ledger*. Sem `ao` (ou `false`, `null`, `enabled: false`, `intensity: 0`), quadro idêntico byte a byte ao master (LDR, HDR, HDR + bloom + FXAA). `scripts/gtao-check.mjs`. Limite: um ShaderMaterial com vertex próprio entra no pré-passe sem o deslocamento dele. **Falta a paridade WebGPU** (o backend WebGPU não tem pré-passe, HDR nem pós) | novo | M/L | cena-teste de cantos (caixa em L): oclusão em 90° dentro de ±10% da referência *ray-traced* offline; sem halos > 2 px nas bordas. **Medido** (`scripts/gtao-check.mjs`, SwiftShader, 1280×720, raio 1, `"high"`): caixa em L só com luz ambiente contra referência *ray-traced* (160 mil raios cosseno por ponto contra as duas faces; = a fórmula analítica): com raio duro (`falloff` 0.01) a oclusão a ≤ 0.1 raio do canto fica a **1.6%** (perspectiva) / **2.3%** (ortográfica) da referência, ≤ 5.6% em todo o perfil 0.02–1.5 raio, chão aberto a 0.4% (sem auto-oclusão); com o `falloff` padrão 0.6 (modelo de *falloff* diferente do da referência, informativo) 4.9% no canto e até 17% a 0.2 raio. Halos: objetos 9 unidades à frente de uma parede, **0 px** de fundo escurecido > 3 níveis e 0 px do primeiro plano alterado pela parede (sem o peso bilateral, bilinear puro: 2 px). Sem luz ambiente, o quadro com `ao` = sem `ao` (hash igual: a luz direta não é ocluída); com `aa: "none"` nenhum pixel fica mais claro | +0.6–1.2; G7: pátio com grama (360 *quads* com alpha test e vento) a 1280×720 em SwiftShader (software, só relativo): +62 / +75 / +88 ms (low / medium / high) sobre 84.5 ms em LDR + FXAA, +79 / +96 / +117 sobre 128 ms em HDR + bloom + FXAA; divisão aproximada no medium: pré-passe ≈ 3, GTAO ≈ 30, denoise ≈ 15–25, *upsample* nos programas iluminados ≈ 15–30 ms. **p95 no RTX 3060 pendente** (medição do dono) |

### Fase 3: personagens

| ID | Item | NS | Esf. | Aceite | ms |
| --- | --- | :-: | :-: | --- | ---: |
| D1 | *Streams* de geometria com versão (upload só do que mudou) | ✔ §1.4 | S | upload Arcanist 721.056 B → ≤ 600.880 B; hash idêntico | CPU −0.1 |
| D3 | Provedor de paleta, segundo ator | ✔ §1.4 | M | unidades de Highland idênticas; 2 atores = 2 × 1.472 B | 0 |
| D4 | **Morph na GPU** `GF_MORPH`: deltas RGBA16F em textura, caminho opt-in separado (decisão do dono), aplicado também à sombra | ✔ §1.4 | M/L | GPU = CPU dentro de 1 nível; mapa de sombra = CPU ± ε; `facialControl` ≥ 1% | CPU −3 a −3.5 (pose/skin), GPU +0.1 |
| Art P1 | Pálpebras, olhos, morphs e materiais de pele/olho/cabelo nos GLBs | ✔ §8 #4 | L | capturas neutro/piscar/expressão | — |
| G8 | Pele: **pré-integrada** (LUT de Penner por curvatura, barata, GL2) como padrão, e SSS **separável em tela** (Jimenez) opcional por máscara de stencil | novo | M | perfil de difusão: degrau de luz numa esfera tem largura de penumbra vermelha > verde > azul (razões ±15% do perfil); desligado idêntico | +0.05 / +0.3–0.6 |
| G9 | Cabelo em **cards**: alpha-test + *alpha-to-coverage* com MSAA ou *dither* com TAA; especular anisotrópico Kajiya-Kay com 2 lobos; ordem de profundidade estável | novo | M | silhueta estável: diferença temporal na borda do cabelo ≤ 0.05 na trilha do fixture; 2 realces deslocados visíveis | +0.1–0.3 |
| G10 | Olhos: íris com refração por parallax, córnea com especular próprio, oclusão do canto e *catchlight* do IBL | novo | S/M | close-up do fixture: realce da córnea se move com a luz e a íris não "desliza" (teste de vista lateral a 30°) | ≈0 |
| G11 | Pano: lobo de *sheen* (Charlie/Estevez-Kulla) na `gf_brdf`; `KHR_materials_sheen` | novo | S | forno branco com sheen ≤ 1.0; glTF de teste igual à referência Khronos ±0.05 | ≈0 |
| — | Simulação de pano / física secundária | NS: adiado | XL | — | — |

### Fase 4: ambiente e GI

| ID | Item | NS | Esf. | Aceite | ms |
| --- | --- | :-: | :-: | --- | ---: |
| G12 | **Probes**: cubemaps de reflexão *box-projected* por volume e grade de irradiância SH L2 assados no Editor ou na carga (rasterizando a cena 6× por probe); *blend* por peso. **Feito (AAA-02, só WebGL, opt-in):** `ReflectionProbe` (`scene.Add`, `scene.reflectionProbes`; componente de nó `ReflectionProbe` em `NODE_COMPONENT_SCHEMAS`, logo o Editor o mostra, e `SceneDocument.ToManifest3D` → `reflectionProbes` na posição de mundo do nó): caixa de influência alinhada aos eixos (`size`, `center`), `blendDistance`, `resolution` (16–512), `mode` `"once"` \| `"onChange"` \| `"realtime"` (orçamento `renderer.probeBudget`: passos por quadro, 12 por atualização = 6 faces desenhadas + 6 pré-filtradas num segundo cubo trocado só quando completo), `boxProjection`, `intensity`, `irradiance` (SH9 L2 da mesma captura, leitura de 32² como o M4), `near` / `far`. Captura: a cena 6× (opacos, transparentes, céu; `mesh.reflect = false` fica de fora; sem probes, SSR nem AO) num cubo RGBA16F depois do passe de sombra, mips e o pré-filtro GGX do M4 (`IBL_PREFILTER_FRAGMENT`). Aplicação: variante `GF_PROBES` dos programas GF_IBL (o radiance especular do gf_ibl passa por `gfReflectionRadiance`, a irradiância por `gfReflectionIrradiance`): por malha os 2 probes de maior peso no centro da esfera envolvente (empate: a caixa menor), por pixel o mais específico cobre `w0`, o outro `w1 (1 − w0)` e o IBL o resto; correção de paralaxe por interseção com a caixa. `renderer.BakeReflectionProbes(scene)` recaptura tudo (o "Bake" do Editor; a UI fica para outro PR). `stats.probes`, escopo `probes` no RenderProfiler, alvos `reflectionProbe<n>` no *ledger*. Uniformes `uProbe*` (gf_lights intacto). Terreno, folhagem e água não recebem probes (o terreno já usa os 16 *samplers*; pior caso medido do programa padrão com IBL + molhado + CSM + GTAO + SSR + probes: 16). **Falta:** a grade de irradiância (só SH por probe), a referência *path-traced* do aceite, caixas rotacionadas, paridade WebGPU | novo (NS: "adiado") | L | arena fixa: diferença entre probe e referência *path-traced* offline ≤ 10% de luminância média nas paredes; sem *pop* ao cruzar volumes (≤ 0.02 entre frames). **Medido** (`scripts/reflections-check.mjs`, SwiftShader, 1280×720): desligado = hash do master (LDR + FXAA, HDR + bloom + FXAA, MSAA, AO, volumétrico, com `--baseline`). Sala com chão alagado (espelho), probe 512² no centro, contra a reflexão planar: desalinhamento por *block matching* (109 blocos de 24 px) mediana / p75 **3,0 / 23,3 px** com *box projection* contra **56,5 / 64,0 px** sem. Sem *pop*: esfera cromada atravessando a fronteira de duas salas a 2 cm/quadro, maior variação da cor média da esfera **0,0029** (borda dura: 0,0057; o *blend* é por pixel, então nem a borda dura salta); câmera andando 5 cm/quadro pelos dois volumes, maior \|Δ\| médio entre quadros **0,0074** (só IBL: 0,0059). **Referência path-traced e p95 no RTX 3060 pendentes** | +0.1–0.3; AAA-02 (SwiftShader, só relativo, rua molhada 1280×720 HDR + bloom + FXAA, 181 ms): probe "once" +11 ms (+6%); "realtime" 6 passos/quadro +41 ms de mediana com picos nos quadros do pré-filtro (p90 1,1 s: o pré-filtro GGX em *software* domina), 1 passo/quadro +145 ms |
| G13 | Lightmaps opcionais (UV2) para arenas fixas, *bake* offline em ferramenta do Editor; RGBM ou RGBA16F | novo | XL | cena-teste com *bake* compara ±10% com o *path tracer* do próprio *baker* | ≈0 |
| G14 | **SSR** *Hi-Z* em meia resolução sobre HDR, *fallback* para probe/IBL. **Feito (AAA-02, só WebGL, opt-in):** `ssr` / `renderer.ssr` / `settings.render.ssr` (schema com `SSR_FIELDS`, como `ao` e `volumetric`): `intensity`, `maxRoughness` (0,6), `fadeStart` (0,35), `maxDistance`, `thickness`, `steps` (8–128, 32), `refine` (0–8, 5), `edgeFade`. Pré-passe em meia resolução (RGBA16F normal octaédrica + rugosidade, profundidade DEPTH32F) com o código de superfície do próprio programa de cada malha (variante `GF_SSR_GBUFFER`: mapas de normal, filme molhado e poças do GF_WET, camadas de terreno) cortado antes da iluminação; materiais legados, unlit e ShaderMaterials só ocluem (rugosidade 1). Traço em meia resolução: **marcha linear no espaço da tela com refinamento binário, não Hi-Z** (no WebGL2 a pirâmide de profundidade mínima custa log2(tamanho) passes por quadro, 9 a 1280×720, e o percurso Hi-Z diverge; para os raios rasantes de ruas e poças 32 passos + 5 bissecções em meia resolução caem a um texel do cruzamento), profundidade interpolada em perspectiva, *jitter* IGN fixo por pixel, rejeição de faces de trás e do próprio plano do raio. Cor: o ponto atingido é reprojetado no quadro anterior e lido de uma cópia HDR do quadro anterior (antes do bloom e do *tonemap*, meia resolução, mips) no nível do cone (α GGX × distância): blur por rugosidade. Confiança com *fade* por rugosidade, borda da tela (do ponto e da reprojeção), distância, raios para a câmera e espessura; *resolve* 3×3 sensível à profundidade. Os programas GF_IBL opacos (variante `GF_SSR`) usam `ambiente × (1 − a) + ssr` **dentro** do *split-sum* (Fresnel e BRDF do material), então onde o raio erra fica o probe / IBL (*fallback*); a poça do GF_WET com reflexão planar substitui o que eles devolvem. Primeiro quadro sem SSR (sem quadro anterior); objetos em movimento refletem com um quadro de atraso. `stats.ssr`, escopo `ssr`, alvos `ssr` e `ssrHistory`. Uniformes `uSsr*`. Acúmulo temporal com `aa: "taa"` (AAA-07, G4a: erro contra a referência convergida 0,067 → 0,003). **Falta:** paridade WebGPU | novo | M/L | plano de espelho: SSR ≤ 0.05 contra a reflexão planar existente na área visível. **Medido** (`scripts/reflections-check.mjs`, SwiftShader, 1280×720): chão alagado (poça GF_WET, rugosidade 0), câmera baixa, quadro com SSR contra o quadro com a reflexão planar nos pixels onde o raio acertou (alfa ≥ 0,98, a 3 px de silhuetas; 48 036 px, 5,2% do quadro): \|Δ\| médio **0,0035**, p95 0,0105 (sinal da reflexão: 0,139). Rua molhada à noite (neon HDR, bloom): SSR + probe ligados sem erro GL em LDR, HDR + bloom + FXAA, MSAA, AO e volumétrico. **p95 no RTX 3060 pendente** (medição do dono) | +0.8–1.5; AAA-02 (SwiftShader, só relativo, rua molhada 1280×720 HDR + bloom + FXAA, 181 ms): +61 ms (+34%) com 32 passos, +75 ms (+41%) com 64; SSR + probe +74 ms (+41%) |
| G15 | Névoa volumétrica GL2: *raymarch* em meia resolução no pós, com o mapa de sombra (light shafts) e *dither* + blur; HG phase. **Feito (AAA-03, só WebGL, opt-in):** `volumetric` / `renderer.volumetric` / `settings.render.volumetric` (schema com `VOLUMETRIC_FIELDS`, então `Level3D`/`module3D()` e o Editor o mostram como `ao`), `scene.volumetric` e `.gfenv` `atmosphere.volumetric` (`density`, `heightDensity`, `lightScattering` e `color` são curvas do dia; `minQuality` 2); o valor do renderer vence o da cena (`{ enabled: false }` desliga). Campos: `enabled`, `density`, `heightDensity`, `height`, `heightFalloff`, `anisotropy` (g do HG, ±0.95), `lightScattering`, `color` (radiância ambiente espalhada; omitida = cor da névoa da cena), `noise` / `noiseScale` / `noiseSpeed` (ruído 3D de valor rolado pelo vento), `steps` (4–128, 24), `maxDistance` (64), `localLights` (4 pontuais + 2 spots mais relevantes no olho, sem sombra). Meio σ(y) = densidade + densidade de altura × e^(−falloff (y − altura)), o mesmo modelo do `gfFog` exp + altura, com profundidade óptica de cada segmento integrada exatamente (homogêneo não depende de `steps`) e espalhamento conservativo (Hillaire 2015). Visibilidade do mapa de sombra por segmento (mapa único ajustado ou a cascata da profundidade de vista do ponto com CSM). Passos quadráticos até `maxDistance`, *jitter* por *interleaved gradient noise* fixo por pixel (câmera parada = imagem parada), cauda analítica além de `maxDistance`; dois blurs bilaterais separáveis de 7 taps em meia resolução (RGBA16F quando renderizável) e *upsample* bilateral conjunto composto `ONE, SRC_ALPHA` entre os opacos e os transparentes: antes do bloom e do tonemap no HDR, no quadro LDR sem HDR. Profundidade por um *blit* para o alvo de cópia do G16 (quadro do canvas vai para fora da tela, como no G16). Escopo `volumetric` no RenderProfiler e alvo `volumetric` no *ledger*; `stats.volumetric`. Sem `volumetric` (ou `false`, `null`, `enabled: false`, densidade 0, o da cena desligado pelo renderer), quadro idêntico byte a byte ao master (LDR + FXAA, HDR + bloom + FXAA, MSAA, `ao`). `scripts/volumetric-check.mjs`. Limites: transparentes ficam só com a névoa analítica; a névoa volumétrica **soma-se** à analítica da cena (para trocar uma pela outra, desligue `scene.fog`); câmera ortográfica marcha raios paralelos a partir do plano próximo (o `gfFog` mede a distância até a posição da câmera); sem sombra de luzes locais. **Falta a paridade WebGPU** (G21) | novo | M | desligado idêntico; névoa homogênea sem sombra = `gfFog` exp ±0.02. **Medido** (`scripts/volumetric-check.mjs`, SwiftShader, 1280×720): desligado = hash do master nas 4 configurações (e com `--baseline` do master). Meio exp + altura sem sombra contra `scene.fog` exp + altura (caixas de 3 a 90 m, céu excluído): \|Δ\| RGB médio **0.0015**, p99.9 **0.0039** (1 nível), máx. 0.0078, igual com `maxDistance` 20 (cauda analítica); com sol e g = 0 contra `gfFog` de cor + sol: médio 0.0014, máx. 0.0118; HDR ACES: médio 0.0001, máx. 0.0039. Light shafts: sala escura com duas janelas e sol baixo, caminho iluminado de cada raio calculado na CPU: luminância do espalhamento do sol 0.182 em pixels iluminados contra 0.000 nos sombreados, correlação **r = 0.987** (mapa único) / **0.988** (3 cascatas). Estabilidade: câmera parada, ruído 0.6, quadros consecutivos idênticos com o relógio parado; com o vento rolando o ruído a 1/60 s por quadro, máx. **0.0039** (aa none); com FXAA, 228 de 4.6 M pixels (0.005%) nas bordas das janelas mudam > 0.01 pelo teste de borda do FXAA. **p95 no RTX 3060 pendente** (medição do dono) | +1–2; G15: floresta (110 árvores `FoliageMaterial`, `Grass3D`, terreno em camadas, AO) a 1280×720 em SwiftShader (software, só relativo; mediana de 9): +63 / +97 / +90 ms (16 / 24 / 48 passos) sobre 1041 ms em LDR + FXAA + AO (+6–9%), +102 / +80 / +85 ms sobre 1077 ms em HDR + bloom + FXAA + AO (+7–9%); ruído +108 / +137 ms; com 3 cascatas +98 / +172 ms sobre a mesma cena com cascatas sem névoa (+5% / +9%). No SwiftShader o passe quase não cresce com `steps` (o custo fixo de cópia, blur e composição domina); **p95 no RTX 3060 pendente** (medição do dono) |
| G16 | Água 2: refração e absorção por **profundidade da cena** (lê o depth do alvo HDR), espuma por interseção, normais em *flow map*, Gerstner opcional no vertex. **Feito em parte (SC1-15, só WebGL):** cópia de cor e profundidade antes dos transparentes (`uSceneColor`/`uSceneDepth`), absorção, refração, margem e espuma pela profundidade e Fresnel pelo IOR no `WaterMaterial` (`absorption`, `refraction`, `ior`); `scripts/water-check.mjs`. SC1-16: um `ShaderMaterial` cujo fragment declara `uPlanarMap` lê a reflexão planar (`planarReflection`), e o Shader Graph do Editor faz Gerstner, Fresnel por IOR, cáusticas e a reflexão planar. Faltam *flow map* no `WaterMaterial` e a paridade WebGPU | novo | M | rio de Highland: margem com absorção contínua (sem degrau UV); desligado idêntico | +0.2–0.5 |
| G17 | VFX: **soft particles** (fade por profundidade) + emissão HDR (> 1 alimenta o bloom) + distorção opcional | novo (NS §7 "depois de H2 e P2") | S/M | quad cruzando o chão sem aresta dura (gradiente ≤ 1 nível/px); magia com bloom visível | +0.1–0.3 |
| ↳ G17 (SC1-26) | Feito (só WebGL, opt-in), sem a distorção: campos do `ParticleEmitter` (schema, logo o Editor os mostra) `soft` (distância do fade em unidades do mundo, 0 = desligado), `emissive` (multiplica o RGB; > 1 é HDR e alimenta o bloom; no caminho LDR o *framebuffer* satura em 1 por canal, como a soma aditiva já fazia) e `renderMode: "billboard" \| "stretched"` com `stretch` (segundos de movimento; comprimento = tamanho + velocidade × `stretch`). Soft reusa a cópia G16 (`uSceneDepth`): o fragment do sprite (ou do `.gfshader`, quando tem uma saída de cor) é embrulhado e o alfa cai linearmente com a distância em profundidade de vista até a cena; só um emissor soft faz a cópia. Sem os campos, quadro idêntico byte a byte ao master (LDR, HDR, HDR + bloom + FXAA). `scripts/soft-particles-check.mjs`. **Paridade WebGPU: não se aplica ainda** — o backend WebGPU não desenha `ParticleRenderer3D` (nem HDR, pós ou cópia da cena); quando desenhar, a mesma variante (cópia de profundidade + fade) entra lá | — | — | quad no chão (SwiftShader): degrau máx. de luminância 27,1 níveis (duro) → 2,28 / 1,35 / 1,14 / 0,93 com `soft` 0,5 / 1 / 2 / 4 (≤ 1 nível/px e ≤ 1 por canal com 4; 0,93 com 1 em HDR + MSAA); faíscas `emissive` 6: 8.787 px > 1 (870 com 1), bloom muda o quadro 1,57 níveis em média (0,04 com 1); `stretched` 6:1 medido 5,8:1 | fumaça 4×200 a 1280×720 em SwiftShader (software, só relativo): +22 ms, dos quais a cópia G16 ≈ 8–11 ms |
| I1–I3 | Uso estático e atributos por instância; culling por instância na CPU; LOD por tamanho na tela com histerese | ✔ §5.4 | S+M+M | contagens = WebGPU #49 ±1%; sem *popping* na varredura | −(variável) |
| ↳ I2/I3 (SC1-12) | Feito: `InstancedMesh.cullInstances` (esfera por instância × planos de cada passe, em blocos de 64 numa curva Z; empacota na ordem original) e `InstanceLod` (tamanho projetado, histerese, níveis da câmera principal em todos os passes, como o #49); `Scatter3D.cull` (padrão) e `lods` por variante | — | — | enxame do #49: 1.055 / 1.888 / 1.887 e faixas 66/791/198, 6/616/1.266, 17/614/1.256 idênticas; culling não muda pixel; varredura sem idas e vindas (`npm run check:scatter`) | 10k: 466 → 87 ms; 100k: 3,7 s → 222 ms (SwiftShader) |
| G22 | **Vegetação densa (AAA-04)**: vento no vertex (tronco, galho, folha) também na sombra e no pré-passe do AO, translucidez, duas faces, recorte sem *shimmer*; grama em massa sobre o `Terrain3D` com LOD e interação. **Feito (AAA-04, só WebGL, opt-in):** `FoliageMaterial` (tipo `"foliage"` no schema `Material`, logo o Editor o mostra; também em variantes do `Scatter3D`): `trunkSway` / `branchBend` / `leafFlutter` (m com vento 1), `frequency`, `height`, `windMask` `"auto"` \| `"vertexColor"` (COLOR_0: R = *flutter*, G = fase do galho, B = dobra do galho; aí não é tinta) \| `"height"` (pesos pela altura e distância ao eixo), rajadas em ondas que andam a favor do vento (`gustScale`, `gustSpeed`), `translucency` / `translucencyColor`, `twoSided` (normal invertida na face de trás), `brdf: "ggx"` aceito. Vento global do `.gfenv` (`atmosphere.wind`: direção, força, rajada) ou, sem Environment, `scene.wind` / `settings.wind`; vento 0 = nenhum deslocamento (quadro parado idêntico em qualquer relógio). A mesma etapa de vértice desenha os *casters* da sombra (programa de profundidade com o recorte) e o pré-passe de normais do G7, então sombra e AO seguem as folhas. Recorte: a cobertura da borda em ~1 px (alfa / `fwidth`, alfa compensado pelo nível de mip) vai para **alpha-to-coverage** quando o passe é multiamostrado (`SAMPLES > 1`, `aa: "msaa"`; alfa do alvo preservado com `colorMask`) e, sem MSAA, para **hashed alpha** (Wyman & McGuire 2017, limiar preso à superfície; recortes ampliados usam o meio da borda). Variantes `GF_FOLIAGE`, `GF_FOLIAGE_MASK`, `GF_GRASS`, `GF_ALPHA_COVERAGE` derivadas do programa padrão em tempo de compilação (`FoliageVariant.js`): nenhum programa existente muda. `Grass3D` (componente `Grass` de um nó `Terrain3D`, em `NODE_COMPONENT_SCHEMAS`): lâminas instanciadas (4 segmentos; 1 triângulo depois de `detailDistance`) em chunks de `chunkSize` m, um `InstancedMesh` cada (culling por chunk em todos os passes pelo `RenderQueue3D`), densidade por m² × peso da camada de splat `layer` × `mask` (PNG cinza), `exclude` como o `Scatter3D`; LOD por chunk na CPU + por lâmina na GPU: densidade (lodDistance / d)² × *fade*, lâminas ordenadas por *rank* (o chunk desenha só as primeiras que o ponto mais próximo pode querer; a lâmina além da densidade encolhe, sem *pop*; as que ficam alargam até `maxWiden` e nunca ficam abaixo de `minPixelWidth` px); *fade-out* de `fadeStart` a `fadeEnd` como *dither* sobre as lâminas (o *rank* é o limiar: sem padrão por pixel que "ande" com a câmera); cor da raiz à ponta (`color`, `tipColor`), `colorVariation` por lâmina, cor do terreno na base (`rootBlend`, das cores das camadas), normal puxada para cima (`normalUp`); `interactors` (até 4 esferas: `{ node, radius }` segue o nó, ou `{ position, radius }`). `stats.grass` (`fields`, `chunks`, `blades`, `ms`). Sem nada disso, quadro idêntico byte a byte ao master (LDR, HDR + bloom + FXAA, MSAA, `ao`). `scripts/vegetation-check.mjs`. **Por que não `cullInstances` / `InstanceLod` na grama:** com 1 M+ lâminas o teste por instância custa 34.8 ms por passe (CPU) contra 0.2 ms da seleção por chunk; eles seguem para árvores e pedras do `Scatter3D` (com `FoliageMaterial` nas variantes). **Falta a paridade WebGPU** | novo | M/L | sem uso = hash idêntico; câmera parada sem vento = quadros idênticos; diferença temporal nas bordas da grama ≤ 0.05 com a câmera em *dolly*; 1 M lâminas visíveis a 1280×720. **Medido** (`scripts/vegetation-check.mjs`, SwiftShader, 1280×720): sem uso, LDR / HDR + bloom + FXAA / MSAA / `ao` com hash igual ao do master; prado parado sem vento, relógio 1 s = 7 s (FXAA e MSAA); com vento, sombra da árvore muda entre relógios (16 336 px) e nada muda sem vento. *Dolly* de 2 cm/quadro (velocidade de caminhada a 60 fps), *flicker* = média de \|ΔL − ΔL_ref\| nas bordas contra referência 2×2 SSAA: horizonte de grama **0.036** (FXAA) / **0.024** (MSAA), sem alargamento 0.038, sem AA 0.050; folhas em *cards* **0.041** (FXAA, hashed) / **0.029** (MSAA, alpha-to-coverage) contra 0.041 / 0.048 com alpha test duro; só a silhueta contra o céu: grama 0.063 (FXAA) / 0.041 (MSAA), igual ao controle sem grama com FXAA (0.061): o FXAA não tem componente temporal. Escala: 3,5 M lâminas em 100 chunks, **1 670 603 nos draws do passe de cor (1 330 965 mantidas pelo LOD por lâmina)**, 105 draws; CPU por quadro: seleção por chunk 0.2 ms, `RenderQueue.Build` 0.3 ms (0.1 sem grama); `InstanceCuller.Compact` das mesmas lâminas: 34.8 ms por passe (672 ms na 1ª chamada). **p95 no RTX 3060 (orçamento ≤ 4 ms de grama) pendente** (medição do dono) | SwiftShader (software, só relativo), 1280×720: prado padrão (101 mil lâminas nos draws, 55 mil mantidas) 457 ms contra 80 ms sem grama (árvores `FoliageMaterial`; 67 ms com `StandardMaterial`); 1,67 M lâminas 3 110 ms contra 86 ms |
| G23 | **Terreno em camadas (AAA-05)**: camadas PBR por regra (inclinação, altura, orientação, ruído) sobre o splat pintado, *blend* por altura, triplanar nas encostas, anti-*tiling* e *fade* de detalhe por distância. **Feito (AAA-05, só WebGL, opt-in):** campos do componente `Terrain` (schema, logo o Editor os mostra) `heightBlend` (nitidez; 0 = pesos lineares), `antiTiling` `"none"` \| `"hex"` com `hexScale`, `detailFade` [início, fim] (m), `triplanarSharpness`, `layerAnisotropy`; e, em cada item de `layers`, `name`, `normalMap`, `packedMap` (R AO, G rugosidade, B metálico, A altura) ou `roughnessMap` / `aoMap` / `heightMap` separados (lineares), `normalScale`, `triplanar` (inclinação em graus a partir da qual a camada é projetada nos três eixos, transição de 10°) e `rules` `{ slope, height, facing: { direction, min }, noise: { scale, threshold, softness, seed }, softness, strength }`. Combinação: os pesos pintados (normalizados) e, em ordem, cada camada com regras cobre o que está abaixo (`w = w × (1 − c) + c`), por pixel no shader e por amostra na CPU (`Terrain/TerrainLayers.js`, `Terrain3D.layerWeights` / `LayerWeightsAt`), e o `layer` do `Grass3D` lê o peso depois das regras (sem regras, o mesmo array de antes). Mapas em três `TEXTURE_2D_ARRAY` (albedo `SRGB8_ALPHA8`, normal e *packed* `RGBA8`, 4 camadas, mips completos) montados na GPU a partir das `Texture` de cada mapa (passe de tela cheia por camada, canais separados pela máscara de cor), nas unidades 11–13 do splat, que essa variante não usa: no pior caso (IBL + molhado + GTAO + CSM) o programa usa 16 *samplers* de fragmento, o mínimo do WebGL2. *Blend* por altura: `v = peso + altura`, as camadas a menos de `1 / heightBlend` do maior `v` dividem o pixel. Triplanar com normais *whiteout* (Golus) e correção de sinal por eixo. **Anti-*tiling* escolhido: hex-tiling** (Mikkelsen, JCGT 2022: três *tiles* com deslocamento aleatório por vértice hexagonal, `textureGrad` com os gradientes sem deslocamento, baricêntricas ^6 pesadas pela altura da camada), não tinta/normal de baixa frequência: a tinta só modula o padrão e mantém o período (o pico de autocorrelação no período quase não cai), o hex remove o período, a 3 *fetches* por mapa (2–3 com o corte de *tiles* < 2%). Além do `detailFade`, os mapas tendem à média (último mip) e os *fetches* param. Variante `GF_TERRAIN_LAYERS` (`TerrainLayerVariant.js`) no lugar de `GF_SPLAT`, só com `layered`; GGX, IBL, sombras (CSM incluído), GTAO (o `ao` da camada multiplica o do GTAO), molhado e névoa como antes. Sem nada disso, quadro idêntico byte a byte ao master (LDR, HDR + bloom + FXAA, MSAA, `ao`, com `Grass3D`). `scripts/terrain-layers-check.mjs`. **Falta a paridade WebGPU** | novo | M | sem uso = hash idêntico; triplanar a 60°: densidade de texel ≤ 1,5× a do chão plano; transição musgo→rocha segue a altura, não uma rampa linear; *tiling* visivelmente menor (pico de autocorrelação no período). **Medido** (`scripts/terrain-layers-check.mjs`, SwiftShader, mapas gerados em código): sem uso, LDR / HDR + bloom + FXAA / MSAA / `ao` com hash igual ao do master; 8 combinações compilam sem erro GL nem aviso. Grade de 0,5 m numa rampa de 60° vista de frente contra o chão plano: planar 2,000× ao longo da encosta, **triplanar 1,155×** (1,000× na transversal). Rampa pintada musgo→rocha em 8 m, só luz ambiente (peso da rocha = r / (r + g) por pixel): `heightBlend` 8 → \|w − previsão pelos mapas de altura\| **0,000** (0,187 com os mapas deslocados), \|w − rampa\| 0,248, 86,7% dos pixels decididos (< 0,05 ou > 0,95), correlação w × (h_rocha − h_musgo) dentro de cada 1/16 da faixa **0,69** (w é quase binário); controle `heightBlend` 0: \|w − rampa\| 0,002, correlação −0,018. Pedras repetidas a cada 2 m (64 px) vistas de cima: autocorrelação no período **1,000 → 0,011 / 0,006** (x / y) com hex, desvio de luminância 61,4 → 54,5. Encosta vista de cima: peso da rocha GPU × CPU \|Δ\| médio 0,013; grama na camada 0 em declives > 40°: 8,22% das lâminas sem regras, **0,34%** com a regra da rocha. **p95 no RTX 3060 pendente** (medição do dono) | SwiftShader (software, só relativo), encosta 1280×720 sem grama: splat 137 ms; regras + PBR + *blend* 641 ms; + triplanar 752 ms; + hex 1312 ms |
| G24 | **Decals projetados (AAA-06)**: decals em volume (caixa) sobre o depth, com albedo, normal, rugosidade e emissivo; ordem e máscara por camada (grafite, faixas de rua, sujeira, poças). **Feito (AAA-06, só WebGL, opt-in):** `Decal3D` (`scene.Add`, `scene.decals`; componente de nó `Decal` em `NODE_COMPONENT_SCHEMAS`, logo o Editor mostra seus campos; `Decal3D.Fields()`; entradas `decals` do manifesto com a matriz de mundo do nó, que o decal segue quando há `transforms`): caixa = transform do nó × `size`, projeção ao longo do −Y da caixa (u em +X, v em −Z); `albedoMap` (alfa = máscara de todos os canais), `normalMap`, `ormMap` (G rugosidade, B metálico), `color`, `opacity`, `albedoBlend` / `normalBlend` / `surfaceBlend`, `flatten` (sem mapa de normal, puxa o normal map da superfície para a normal geométrica: poças), `normalScale`, `roughness`, `metallic`, `emissive` (× cor do decal; HDR acima de 1), `angleFade` [40, 60]° (normal da superfície × eixo de projeção), `edgeFade`, `depthFade`, `order`, `layerMask` (bits) e `uvOffset` / `uvScale` (atlas). **Desenho, à la DBuffer do UE4, antes da luz:** pré-passe em resolução cheia só das malhas opacas que recebem (depth `DEPTH_COMPONENT32F` + RGBA8 normal geométrica e camadas, com a projeção da câmera principal, jitter do TAA incluído), depois as faces de trás de cada caixa (câmera pode estar dentro; sem depth test): cada pixel reconstrói a posição do depth, testa a caixa e mistura "over" (pré-multiplicado, alfa = o que resta da superfície) em 3 camadas RGBA8 de um `TEXTURE_2D_ARRAY` (um sampler: albedo; normal; rugosidade / metálico / emissivo ÷ 16); gradientes de UV pelo vizinho na mesma superfície (depth mais próximo), sem salto de mip nas bordas. Variante `GF_DECALS` do programa lit (legado, `ggx`, IBL, molhado, splat, terreno em camadas; `DecalVariant.js`) compõe albedo, normal, rugosidade e metálico sob o buffer depois do código de superfície e antes do filme molhado, da luz e do pré-passe do SSR (poças de decal refletem por SSR); soma o emissivo. Máscara: `mesh.decalLayers` (bits; "auto" = 1 para malhas lit opacas, 0 para skinned) × `layerMask`; só malhas do pré-passe leem o buffer, então personagem / props fora da máscara nunca recebem; `FoliageMaterial`, água, transparentes, unlit e `ShaderMaterial` nunca recebem. `stats.decals`, escopo `decals` do profiler, alvo `decals` no *ledger* (20 B/px). Uniforms `uDecal*`. Sem decal que desenhe (desligado, fora da vista, sem malha na camada), quadro idêntico byte a byte ao master. `scripts/decal-check.mjs`. **Falta a paridade WebGPU** | novo | M | quina sem estiramento > 60° (fade por normal); 200 decals ≤ 1 ms no RTX 3060; sem uso = hash idêntico. **Medido** (`scripts/decal-check.mjs`, SwiftShader, 1280×720): sem uso, LDR + FXAA / HDR + bloom + FXAA / MSAA / `ao` / TAA / HDR + SSR + volumétrico + `ao` + bloom e com decal desligado, fora da vista ou sem receptor: hash igual ao do master. Projeção de um decal com UV codificado (R = u, G = v) contra a superfície analítica: plano \|ΔUV\| médio **0,52** / p95 **0,93** texel (mapa 256²), rampa de 30° 0,52 / 0,93, cilindro 0,55 / 0,96; IoU da pegada 1,0000 / 1,0000 / 0,9998. Camadas: personagem (`decalLayers` 0) e prop (camada 2) dentro de uma poça (`layerMask` 1): **0** de 41 446 pixels alterados (LDR + FXAA e HDR + TAA). Fade por ângulo, `angleFade` [40, 60], faixas de 0° a 85°: cobertura 1 / 1 / 1 / 0,875 / 0,545 / 0,196 / 0 / 0 / 0 em 0 / 20 / 35 / 45 / 50 / 55 / 60 / 70 / 85°, \|Δ\| máx. 0,010 contra o gêmeo de CPU, **nada a partir de 60°** (estiramento ≤ 2×). TAA / HDR + bloom, SSR + `ao` + volumétrico + TAA, MSAA e terreno em camadas + IBL + `ao` + CSM: sem erro GL, decal estável (variação do último quadro ≤ 0,001). **p95 no RTX 3060 pendente** (medição do dono) | SwiftShader (software, só relativo), rua HDR 1280×720: sem decal 123 ms; 1 decal 140 ms (pré-passe); 50 decals 237 ms; 200 decals 508 ms; CPU do passe 0,1 / 0,6 / 1,1 ms |
| M5 | KTX2 sem supercompressão (BC7/ASTC/ETC2) sob demanda, fora do bundle principal (decisão do dono) | ✔ §4.6 | M | fixtures KTX2 gerados decodificam; *fallback* PNG; memória de textura −75% no *ledger* | ≈0 (−banda) |
| P1–P3 | Variante WGSL do shader, contrato da pilha de pós, harness de paridade | ✔ §6.4 | S+M+S/M | Highland grading idêntico | 0 |

### Fase 5: só WebGPU

| ID | Item | NS | Esf. | Aceite | ms |
| --- | --- | :-: | :-: | --- | ---: |
| D2, D5 | Convenções de clip/sombra; skin + morph em WGSL | ✔ §1.4 | S + M | paridade ≤ 0.01 / 0.01% | — |
| I4 | Culling em compute (`visibility.js` promovido para `cull: "gpu"`) | ✔ §5.4 | M | números do Mesh Studio (−70%) via API do engine | −1 a −2.5 (swarm) |
| G18 | **Clustered forward**: grade 16×9×24, *light lists* em storage buffer, remove o limite 4+2. **Ponte no WebGL2 (SC2-09, feita):** seleção por objeto (`Light/LightAssignment.js`, `renderer.lightSelection` "auto" por padrão, "scene" = regra antiga): cada malha desenhada recebe suas 4 pontuais + 2 spots mais relevantes (intensidade × luminância × atenuação na esfera envolvente × cone do spot), com histerese (1.1×) e *fade* contínuo do peso (uma luz entra ou sai do conjunto com peso 0). Os arrays de gf_lights não mudam (nenhum uniform novo); cenas com ≤ 4 pontuais / ≤ 2 spots desenham quadros idênticos ao master (hash GL pinado). Sombras só na direcional principal (sombra de spot fica para depois). Medido em `scripts/night-lights-check.mjs` (SwiftShader, software, 1280×720): rua de 160 m com 16 postes e 2 faróis, cada malha recebe ≤ 4 + 2 (as 4 mais próximas que a alcançam); câmera em *dolly*: 0 trocas de conjunto; carro a 15 m/s: 352 trocas, 0 idas e voltas, *pop* das trocas 0.0000 (aceite ≤ 0.02); rua densa (poste a cada 4 m, teste de estresse): *pop* máx. 0.149 em ≤ 9 px por quadro contra 0.17 em até 5498 px com troca seca; atribuição de 500 malhas × 64 luzes ≈ 1.5–1.7 ms de CPU por quadro (mediana; p95 2.6–3.0); custo do quadro igual ao do master dentro do ruído do software. Malhas grandes recebem só suas 4 luzes: dividir. **Falta a paridade WebGPU** (o piloto WebGPU não tem luzes; lá o caminho é este G18) | novo | L | 256 luzes pontuais a 1080p ≤ +1 ms; resultado = forward atual com ≤ 4 luzes (≤ 0.01) | +0.2–0.5 |
| G19 | Partículas em compute (spawn/update/sort bitônico), *indirect draw* | novo | L | 100k partículas ≤ 1 ms GPU; determinismo de seed | +0.3–1.0 |
| G20 | Oclusão Hi-Z (pirâmide de profundidade do frame anterior + teste em compute), *two-phase* | novo | L | cidade de teste: draws −30% ou mais sem objetos faltando (diferença ≤ 0.01) | −(variável) |
| G21 | Névoa volumétrica em **froxels** (3D, *temporal reprojection*), substitui G15 no WebGPU | novo | L | = G15 ±0.03 com custo ≤ 50% | +0.5–1 |
| D7 | Deformação uma vez por frame (compute) | ✔ §1.4 (condicional) | L | só se o gate de §1.6 disparar | — |
| — | RT, GI dinâmica (DDGI/SDF), *visibility buffer* estilo Nanite | fora de escopo | — | sem RT no WebGPU; SDF/voxel GI é pesquisa, não PR | — |

### Ordem sugerida em uma linha

P0 → H1 → M1 → H2 → H3 (+ G1) → M2/M3 → H6 → H5 → M4 (+ G3) → H4 → G4 → G7 → H7 → D1/D3/D4 →
G17 → G16 → G8–G10 → G12 → I1–I3/M5 → Fase 5.

Para Highland, a ordem de valor é:

1. sRGB + HDR + tonemap + bloom + FXAA;
2. GTAO;
3. IBL difusa do céu (G3);
4. soft particles com emissão HDR;
5. água 2;
6. CSM, só se surgirem mapas grandes ou câmeras livres.

---

## 5. Incertezas e o que verificar

| Afirmação | Status | Como verificar |
| --- | --- | --- |
| MK1 usa UE4 e, portanto, não usa Lumen | forte (pela versão do engine) | slides GDC da NetherRealm citados no *handoff* |
| Recursos do MK1 marcados com (inf.): SSS profile, cards de cabelo, auto-exposure, volumetric fog, lightmaps | inferidos dos padrões do UE4 | DF/GDC do MK1, ou captura de frame (RenderDoc no PC) |
| GTA V: 4 cascatas em 1024×4096 | provável (Courrèges, confirmado no estudo do RDR2) | reler a parte 1 de Courrèges (`adriancourreges.com` está bloqueado nesta sessão) |
| GTA V: BRDF exata, SSR, GI pré-computada | **(?)** | — |
| Custos marcados (est.) | sem medição | `RenderProfiler` com GPU real em cada PR |
| WebGPU sem RT em 2026 | **(?)** (não há extensão RT padronizada que eu conheça) | gpuweb/gpuweb *proposals* |

**Referências:**

- NetherRealm, GDC 2025, "Mission Kontrol" (slides): link em GameForgeJS.Demos `examples/cosmic-lab-3d/RENDERING-HANDOFF.md:9`.
- Digital Foundry, análise do MK1 (PS5/Series/Switch): link em `RENDERING-HANDOFF.md:8`.
- A. Courrèges, ["GTA V – Graphics Study"](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/),
  [parte 2](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study-part-2/) e
  [parte 3](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study-part-3/).
- ["RDR2 graphics study"](https://imgeself.github.io/posts/2020-06-19-graphics-study-rdr2) (CSM 4 × 1024², "igual ao GTA5").
- [NVIDIA, GTA V PC Graphics & Performance Guide](https://www.nvidia.com/en-us/geforce/news/grand-theft-auto-v-pc-graphics-and-performance-guide/).
- Técnicas:
  - Karis, "Real Shading in UE4" (SIGGRAPH 2013: GGX, split-sum);
  - Jimenez et al., "Practical Real-Time Strategies for Accurate Indirect Occlusion" (GTAO, 2016);
  - Penner, "Pre-Integrated Skin Shading" (GPU Pro 2);
  - Jimenez, "Separable Subsurface Scattering" (2015);
  - Kajiya-Kay (1989);
  - Engel, "Cascaded Shadow Maps" (ShaderX5);
  - Fernando, "PCSS" (2005);
  - Olsson, "Clustered Deferred and Forward Shading" (HPG 2012);
  - Hillaire, "Physically Based Sky/Volumetrics" (SIGGRAPH 2015/2020).
