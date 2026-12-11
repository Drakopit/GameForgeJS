# Cosmic Lab

Serve the repository over localhost and open `examples/cosmic-lab/` in a WebGL 2 browser.
The lab renders through GameForgeJS's ShaderMaterial postprocess and generates its visuals
procedurally from GLSL.

- **Black hole:** a tilted, turbulent accretion disk, a central shadow, asymmetric glow and a
  bent background starfield. Adjust inclination to see the far side of the disk arc above and
  below the shadow.
- **Solar star, red giant and hot blue star:** each has its own palette, photosphere granulation,
  corona, moving plasma and prominences. The activity slider controls the strength of the effects.
- **Pause** freezes the animation for inspection. With reduced motion enabled, it opens paused.

The black hole uses a stylized approximation of light bending for the scene composition.
This lab runs on WebGL 2 and is separate from the 1080p mesh benchmark.
