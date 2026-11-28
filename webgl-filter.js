/**
 * webgl-filter.js
 * GPU-accelerated real-time video enhancement pipeline using WebGL.
 * Supports: Unsharp Mask (Sharpness), Denoise/Smoothing, HDR Contrast, Saturation, Brightness.
 */

class WebGLVideoEnhancer {
  constructor(canvas) {
    this.canvas = canvas;
    const glOpts = {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    };
    this.gl = canvas.getContext('webgl', glOpts) || canvas.getContext('experimental-webgl', glOpts);

    this.fallback2d = null;
    this.program = null;
    this.texture = null;
    this.uniforms = {};

    if (!this.gl) {
      console.warn('[WebGLVideoEnhancer] WebGL unavailable, falling back to 2D Canvas + CSS filter.');
      this.fallback2d = canvas.getContext('2d');
      return;
    }

    this._initWebGL();
  }

  _initWebGL() {
    const gl = this.gl;

    const vsSource = `
      attribute vec2 a_position;
      attribute vec2 a_texCoord;
      varying vec2 v_texCoord;
      void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
        v_texCoord = a_texCoord;
      }
    `;

    const fsSource = `
      precision mediump float;
      uniform sampler2D u_image;
      uniform vec2 u_texelSize;
      uniform float u_sharpness;   // 0.0 .. 1.5
      uniform float u_contrast;    // -0.5 .. 1.0
      uniform float u_saturation;  // -0.5 .. 1.0
      uniform float u_brightness;  // -0.5 .. 0.5
      uniform float u_denoise;     // 0.0 .. 1.0
      varying vec2 v_texCoord;

      vec3 sampleClamped(vec2 uv) {
        return texture2D(u_image, clamp(uv, 0.001, 0.999)).rgb;
      }

      void main() {
        vec3 center = sampleClamped(v_texCoord);

        // 1. Sample 4-neighbor + diagonal for blur / denoise / unsharp mask
        vec3 n  = sampleClamped(v_texCoord + vec2(0.0, -u_texelSize.y));
        vec3 s  = sampleClamped(v_texCoord + vec2(0.0,  u_texelSize.y));
        vec3 e  = sampleClamped(v_texCoord + vec2( u_texelSize.x, 0.0));
        vec3 w  = sampleClamped(v_texCoord + vec2(-u_texelSize.x, 0.0));
        vec3 blur = (center * 4.0 + n + s + e + w) / 8.0;

        // 2. Edge-aware light denoise (smooth flat areas, keep edges sharp)
        float edgeDiff = length(center - blur);
        float smoothWeight = clamp(1.0 - edgeDiff * 6.5, 0.0, 1.0) * u_denoise * 0.65;
        vec3 base = mix(center, blur, smoothWeight);

        // 3. Unsharp Mask (Sharpness)
        vec3 detail = base - blur;
        vec3 color = base + detail * (u_sharpness * 2.2);

        // 4. Brightness
        color += u_brightness * 0.35;

        // 5. Contrast / HDR Look (S-curve + linear contrast)
        float cFactor = 1.0 + u_contrast * 0.75;
        color = (color - 0.5) * cFactor + 0.5;
        if (u_contrast > 0.0) {
          vec3 scurve = color * color * (3.0 - 2.0 * clamp(color, 0.0, 1.0));
          color = mix(color, scurve, u_contrast * 0.35);
        }

        // 6. Saturation (Rec.709 luminance)
        float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
        color = mix(vec3(luma), color, 1.0 + u_saturation);

        gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
      }
    `;

    const vs = this._compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fsSource);

    this.program = gl.createProgram();
    gl.attachShader(this.program, vs);
    gl.attachShader(this.program, fs);
    gl.linkProgram(this.program);

    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      console.error('WebGL program link error:', gl.getProgramInfoLog(this.program));
      return;
    }

    gl.useProgram(this.program);

    // Fullscreen quad
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1,  1, -1, -1,  1,
      -1,  1,  1, -1,  1,  1
    ]), gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(this.program, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    // Texture coords (flipped Y for HTMLVideoElement)
    const texBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, texBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      0, 1,  1, 1,  0, 0,
      0, 0,  1, 1,  1, 0
    ]), gl.STATIC_DRAW);

    const texLoc = gl.getAttribLocation(this.program, 'a_texCoord');
    gl.enableVertexAttribArray(texLoc);
    gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 0, 0);

    // Create texture
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.uniforms = {
      texelSize:  gl.getUniformLocation(this.program, 'u_texelSize'),
      sharpness:  gl.getUniformLocation(this.program, 'u_sharpness'),
      contrast:   gl.getUniformLocation(this.program, 'u_contrast'),
      saturation: gl.getUniformLocation(this.program, 'u_saturation'),
      brightness: gl.getUniformLocation(this.program, 'u_brightness'),
      denoise:    gl.getUniformLocation(this.program, 'u_denoise')
    };
  }

  _compileShader(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader compile error:', gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  render(video, params) {
    if (!video || video.readyState < 2) return;

    const w = this.canvas.width;
    const h = this.canvas.height;

    if (this.fallback2d) {
      const ctx = this.fallback2d;
      const b = 100 + params.brightness;
      const c = 100 + params.contrast;
      const s = 100 + params.saturation;
      ctx.filter = `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
      ctx.drawImage(video, 0, 0, w, h);
      ctx.filter = 'none';
      return;
    }

    const gl = this.gl;
    if (!this.program) return;

    gl.viewport(0, 0, w, h);
    gl.useProgram(this.program);

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    gl.uniform2f(this.uniforms.texelSize, 1.0 / Math.max(w, 1), 1.0 / Math.max(h, 1));
    gl.uniform1f(this.uniforms.sharpness,  params.sharpness / 100.0);
    gl.uniform1f(this.uniforms.contrast,   params.contrast / 100.0);
    gl.uniform1f(this.uniforms.saturation, params.saturation / 100.0);
    gl.uniform1f(this.uniforms.brightness, params.brightness / 100.0);
    gl.uniform1f(this.uniforms.denoise,    params.denoise / 100.0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
}

window.WebGLVideoEnhancer = WebGLVideoEnhancer;
