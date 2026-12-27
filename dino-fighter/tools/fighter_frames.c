// Renders Dino with the game's own 3D model for the Ikemen GO fighter.
// Reads lines "name sq tilt bob lx0 lx1 ly0 ly1 spk eye mouth mood air yaw S" from stdin,
// writes name.rgba (raw W*H RGBA, with W H in name.txt-free header: first 8 bytes = w,h as int32).
#include "../src/game.c"
void plat_sfx(int id) { (void)id; }
static void star_big(Bmp* b, float spin, float S) {
  rt_begin((int)(32 * S), (int)(32 * S), 16 * S, 16 * S, S);
  VIEW = m3_rotx(0.25f);
  M3 Wm = m3_mul(m3_roty(spin), m3_scale(1.1f, 1.1f, 1.1f));
  M3 I = m3_id(); set_mats(&Wm, &I);
  float ctr[3] = { 0, 0, 3.2f }, bk[3] = { 0, 0, -3.2f };
  for (int k = 0; k < 10; k++) {
    float a0 = k * 0.62832f - 1.5708f, a1 = (k + 1) * 0.62832f - 1.5708f;
    float r0 = k % 2 ? 5.2f : 12.5f, r1 = k % 2 ? 12.5f : 5.2f;
    float p0[3] = { cosf(a0) * r0, -sinf(a0) * r0, 0 }, p1[3] = { cosf(a1) * r1, -sinf(a1) * r1, 0 };
    for (int side = 0; side < 2; side++) {
      const float* c = side ? bk : ctr;
      float e1[3] = { p0[0] - c[0], p0[1] - c[1], p0[2] - c[2] }, e2[3] = { p1[0] - c[0], p1[1] - c[1], p1[2] - c[2] };
      float n[3] = { e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0] };
      float l = sqrtf(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]); if (l > 0) { n[0] /= l; n[1] /= l; n[2] /= l; }
      if (side) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
      V3 va, vb, vc; v3_make(&va, c, n); v3_make(&vb, p0, n); v3_make(&vc, p1, n);
      int low = M3_LOW; M3_LOW = 1; rt_tri(&va, &vb, &vc, 0xFFFFC72A, MAT_SHINY); M3_LOW = low;
    }
  }
  rt_end(b);
}
static void dino3d_big(Bmp* b, const DinoPose* p, float yaw, float S) {
  int W = (int)(DN * S);
  W = 2 * W; rt_begin(W, W, W * 0.5f, W * 0.6f, S);
  LATHE_COARSE = S <= 1.5f;
  VIEW = m3_rotx(CAM_TILT);
  FACE.eye = p->eye; FACE.mouth = p->mouth; FACE.mood = p->mood;
  float sy = p->sq, sx = 1.0f / sqrtf(p->sq);
  M3 turn = m3_roty(yaw);
  M3 body = m3_mul(m3_trans(p->shake, 8, 0), m3_mul(m3_rotx(p->tilt), m3_mul(m3_trans(0, p->bob, 0), m3_mul(m3_scale(sx, sy, sx), m3_trans(0, 13.5f, 0)))));
  M3 Wb = m3_mul(turn, body);
  // legs first (they join the body at the hips; on the ground the feet stay planted)
  for (int i = 0; i < 2; i++) {
    float hl[3] = { i ? 5.9f : -5.9f, -8.5f, 0 }, hip[3], foot[3];   // stubs: their outer sides line up with the body
    m3_pt(&body, hl, hip);
    if (p->air) {
      float fl[3] = { hl[0], -9.5f - (7.2f - p->ly[i]) / sy, p->lx[i] / sx };
      m3_pt(&body, fl, foot);
    } else { foot[0] = hl[0]; foot[1] = 4.6f + p->ly[i]; foot[2] = p->lx[i]; }
    stub(&turn, hip, foot, 5.4f, 0xFFF8FAFF, S > 1.5f ? 14 : 10);
  }
  // two smooth spikes on his back
  M3 s1 = m3_mul(m3_trans(0, 7.5f, -5.5f), m3_mul(m3_rotx(-(0.80f - p->spk)), m3_scale(7.2f, 18, 5.4f)));
  M3 s2 = m3_mul(m3_trans(0, -1.5f, -7.5f), m3_mul(m3_rotx(-(1.25f - p->spk * 1.35f)), m3_scale(6.0f, 14, 4.6f)));
  uint32_t spc = p->gear == 4 ? 0xFFFFC72A : 0xFF5FD04A;   // the star power turns his spikes to shiny gold
  int spm = p->gear == 4 ? MAT_COIN : MAT_SHINY;
  lathe(&Wb, &s1, PROF_SPIKE, 10, S > 1.5f ? 14 : 9, 0, spc, spm);
  lathe(&Wb, &s2, PROF_SPIKE, 10, S > 1.5f ? 14 : 9, 0, spc, spm);
  if (p->gear == 3) {   // the helmet: a round metal cap with a rim and a stripe over the top
    M3 dome = m3_mul(m3_trans(0, 7.6f, 0.4f), m3_scale(12.2f, 10.5f, 11.4f));
    lathe(&Wb, &dome, PROF_BALL + 12, 7, 20, 0, 0xFFF0A23A, MAT_SHINY);
    static const float RIM[8] = { 1, -0.5f, 1.06f, 0, 1.06f, 0.5f, 1, 0.5f };
    M3 rim = m3_mul(m3_trans(0, 7.6f, 0.4f), m3_scale(12.4f, 2.2f, 11.6f));
    lathe(&Wb, &rim, RIM, 4, 20, 1, 0xFFC4761E, MAT_SHINY);
    M3 crest = m3_mul(m3_trans(0, 17.6f, 0.2f), m3_scale(2.0f, 1.4f, 10.0f));
    lathe(&Wb, &crest, PROF_BALL, 13, 8, 0, 0xFFFFE08A, MAT_SHINY);
  }
  if (p->gear == 2) {   // the sword, held out in front of him and swung over
    M3 sw = m3_mul(m3_trans(5, -3, 11), m3_rotx(p->sword));
    static const float BLADE[8] = { 0, 0, 1, 0, 1, 0.82f, 0, 1 };
    M3 bl = m3_mul(sw, m3_mul(m3_trans(0, 7, 0), m3_scale(2.6f, 24, 0.9f)));
    lathe(&turn, &bl, BLADE, 4, 4, 1, 0xFFE8EEF8, MAT_SHINY);
    M3 gd = m3_mul(sw, m3_mul(m3_trans(0, 6, 0), m3_scale(7, 1.4f, 2.2f)));
    lathe(&turn, &gd, PROF_BALL, 13, 8, 0, 0xFFF2B02E, MAT_SHINY);
    M3 gr = m3_mul(sw, m3_mul(m3_trans(0, 2, 0), m3_scale(1.6f, 4, 1.6f)));
    lathe(&turn, &gr, PROF_BALL, 13, 8, 0, 0xFF8B5A2B, MAT_PLAIN);
    M3 pm = m3_mul(sw, m3_mul(m3_trans(0, -2.2f, 0), m3_scale(2.2f, 2.2f, 2.2f)));
    lathe(&turn, &pm, PROF_BALL, 13, 8, 0, 0xFFF2B02E, MAT_SHINY);
  }
  if (p->wing > -5) for (int i = 0; i < 2; i++) {
    float sgn = i ? 1 : -1;
    M3 wg = m3_mul(m3_trans(sgn * 7, 2, -5), m3_mul(m3_rotz(sgn * (0.5f + p->wing)), m3_mul(m3_trans(sgn * 8, 0, 0), m3_scale(9, 4.2f, 2))));
    lathe(&Wb, &wg, PROF_BALL, 13, 12, 0, 0xFFEAF4FF, MAT_PLAIN);
  }
  M3 bd = m3_scale(11.5f, 14.5f, 10.6f);
  lathe(&Wb, &bd, PROF_EGG, 15, S > 1.5f ? 28 : 16, 0, p->hot ? 0xFFFFF0EC : 0xFFF8FAFF, MAT_DINO);
  LATHE_COARSE = 0;
  rt_end(b);
}


int main(void) {
  hd_init(); m3d_build();
  char name[512]; DinoPose p; float yaw, S; int mood, air, gear;
  Bmp b = {0};
  while (scanf("%511s %f %f %f %f %f %f %f %f %f %f %d %d %d %f %f", name, &p.sq, &p.tilt, &p.bob, &p.lx[0], &p.lx[1],
               &p.ly[0], &p.ly[1], &p.spk, &p.eye, &p.mouth, &mood, &air, &gear, &yaw, &S) == 16) {
    p.mood = mood; p.air = air; p.wing = -9; p.sword = 0; p.shake = 0; p.gear = gear; p.hot = 0;
    RT_SS = 2;
    if (gear < 0) star_big(&b, yaw, S); else dino3d_big(&b, &p, yaw, S);
    FILE* f = fopen(name, "wb");
    int wh[2] = { b.w, b.h };
    fwrite(wh, 4, 2, f);
    for (int i = 0; i < b.w * b.h; i++) {
      uint32_t c = b.px[i];
      unsigned char o[4] = { (c >> 16) & 255, (c >> 8) & 255, c & 255, c >> 24 };
      fwrite(o, 1, 4, f);
    }
    fclose(f);
  }
  return 0;
}
