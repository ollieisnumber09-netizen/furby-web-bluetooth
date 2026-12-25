# One ape: the N64 ape model driven by a head and two hands (yours, or another player's from the network).
# The body hangs under the head and turns with it, the arms reach the hands with two-bone IK,
# the hands lie flat on the controllers, and the fingers bend with trigger, grip and thumb.
extends Node3D

const SCALE := 1.25
const SLOTS := {
	"Fur": ["res://assets/ape/fur_tint.png", 0.0],
	"FurLight": ["res://assets/ape/furlight_tint.png", 0.5],
	"HeadFur": ["res://assets/ape/headfur_tint.png", 0.0],
	"Hands": ["res://assets/ape/hand_tint.png", 0.0],
	"Face": ["res://assets/ape/face_tint.png", 0.0],
}
# outfits: slot -> texture (no entry = the normal ape texture above)
const LOOKS := {
	"plain": {},
	"player": {"Fur": "res://assets/chars/suit_blue.png", "FurLight": "res://assets/chars/suit_patch.png"},
	"guard": {"Fur": "res://assets/chars/guard_suit.png", "FurLight": "res://assets/chars/guard_shirt.png",
		"Face": "res://assets/chars/mask_colon.png"},
	"robot": {"Fur": "res://assets/chars/robot_steel.png", "FurLight": "res://assets/chars/robot_dark.png",
		"HeadFur": "res://assets/chars/robot_head.png", "Hands": "res://assets/chars/robot_hand.png",
		"Face": "res://assets/chars/robot_face_green.png"},
}
const MASKS := {":": "res://assets/chars/mask_colon.png", "&": "res://assets/chars/mask_amp.png", "*": "res://assets/chars/mask_star.png"}
const PixelFont := preload("res://scripts/pixel_font.gd")

# where the eyes are, in the model's own space before scaling (the camera sits here)
const EYE := Vector3(0.0, 0.47, 0.12)
# the palm faces away from the controller's buttons (OpenXR grip: +Y is the button/thumb side)
const PALM_FACING := Vector3(0.0, -1.0, 0.0)
# finger chains, knuckle to tip, and how far each knuckle bends (radians) when fully curled
const FINGERS := {
	"Index": ["Index", "Index2", "Index3"],
	"Middle": ["Middle", "Middle2", "Middle3"],
	"Thumb": ["Thumb", "Thumb2"],
}
const BEND := {"Index": [1.0, 1.25, 0.9], "Middle": [1.0, 1.3, 0.95], "Thumb": [0.6, 0.9]}

var hide_head := false            # your own ape: the head is hidden so it doesn't block your view
var look := "player"              # outfit: player (blue suit), guard (black suit + mask), robot, plain
var size := 1.0                   # 1 = a player ape; the robot monkey is much bigger
var letter := ""                  # the letter on a player's suit
var mask := ":"                   # a guard's mask symbol: ":", "&" or "*"
var _patch: ShaderMaterial        # the chest patch material (the suit's letter goes on it)
var _fur: ShaderMaterial          # the suit's main material (blue, or red/blue in hide and seek)
var suit := "blue"
var face_mode := "normal"         # normal (blinks), scared, dead
var limp := false                 # dead: flopped over, no longer driven
var colour := Vector3i(5, 3, 2)   # 0-9 each

var skel: Skeleton3D
var _mats: Array[ShaderMaterial] = []
var _k: Transform3D               # avatar space -> skeleton space parts
var _b := {}                      # bone name -> index
var _arm := {}                    # per side: rest data for the IK
var _body_yaw := NAN              # the body follows the head's turn, but less and a bit late
var _last_drive := 0
var _face: ShaderMaterial          # the face material, whose texture swaps for blinking
var _blink_in := 2.0              # seconds until the next blink
var _blink_t := -1.0              # time into the current blink (-1 = eyes open)
# blink frames: open, a bit closed, half closed, closed
const BLINK_TEX := [
	preload("res://assets/ape/face_tint.png"),
	preload("res://assets/ape/face_blink1_tint.png"),
	preload("res://assets/ape/face_blink2_tint.png"),
	preload("res://assets/ape/face_blink3_tint.png"),
]
# which frame shows during a blink, one entry per 1/30 s: down quickly, a beat closed, up a bit slower
const BLINK_SEQ := [1, 2, 3, 3, 2, 2, 1, 1]


func _ready() -> void:
	var holder := Node3D.new()
	holder.rotation.y = PI        # the model faces +Z; the game's forward is -Z
	holder.scale = Vector3.ONE * SCALE * size
	add_child(holder)
	var model: Node3D = load("res://assets/ape/N64Ape.glb").instantiate()
	holder.add_child(model)
	skel = _find(model, "Skeleton3D")
	var mesh: MeshInstance3D = _find(model, "MeshInstance3D")
	var shader := preload("res://shaders/ape_tint.gdshader")
	for i in mesh.mesh.get_surface_count():
		var src := mesh.get_active_material(i)
		var slot := src.resource_name if src else ""
		var info = SLOTS.get(slot, SLOTS["Fur"])
		var outfit: Dictionary = LOOKS.get(look, {})
		var m := ShaderMaterial.new()
		m.shader = shader
		m.set_shader_parameter("tex", load(outfit.get(slot, info[0])))
		m.set_shader_parameter("lighten", info[1])
		if look == "robot":
			m.set_shader_parameter("shine", 0.45)
		mesh.set_surface_override_material(i, m)
		_mats.append(m)
		if slot == "Face" and look in ["player", "plain"]:
			_face = m           # only real faces blink
		if slot == "Face" and look == "guard":
			m.set_shader_parameter("tex", load(MASKS.get(mask, MASKS[":"])))
		if slot == "FurLight":
			_patch = m
		if slot == "Fur":
			_fur = m
	set_colour(colour)
	if look == "player":
		set_letter(letter)
	_blink_in = randf_range(1.0, 5.0)    # apes don't all blink together
	for i in skel.get_bone_count():
		_b[skel.get_bone_name(i)] = i
	skel.reset_bone_poses()
	_k = global_transform.affine_inverse() * skel.global_transform
	for side in ["L", "R"]:
		_arm[side] = _rest_arm(side)


func _process(delta: float) -> void:
	if _face == null or face_mode != "normal":
		return
	if _blink_t < 0.0:
		_blink_in -= delta
		if _blink_in <= 0.0:
			_blink_t = 0.0
			# now and then a quick double blink, otherwise every 2 to 6 seconds
			_blink_in = 0.35 if randf() < 0.12 else randf_range(2.0, 6.0)
		return
	_blink_t += delta
	var i := int(_blink_t * 30.0)
	if i >= BLINK_SEQ.size():
		_blink_t = -1.0
		_face.set_shader_parameter("tex", BLINK_TEX[0])
	else:
		_face.set_shader_parameter("tex", BLINK_TEX[BLINK_SEQ[i]])


# shows one blink frame and stops blinking (0 = open .. 3 = closed); for screenshots
func hold_blink_frame(frame: int) -> void:
	set_process(false)
	_face.set_shader_parameter("tex", BLINK_TEX[frame])


func _find(n: Node, type: String) -> Node:
	if n.is_class(type):
		return n
	for c in n.get_children():
		var r = _find(c, type)
		if r:
			return r
	return null


# draws the letter on the suit's chest patch
func set_letter(l: String) -> void:
	letter = l.substr(0, 1).to_upper()
	if _patch == null or look != "player":
		return
	var img: Image = (load(LOOKS["player"]["FurLight"]) as Texture2D).get_image()
	img.convert(Image.FORMAT_RGBA8)
	var rows: String = PixelFont.FONT5.get(letter, "")
	if rows != "":
		var s := 4
		for r in 7:
			for c in 5:
				if rows[r * 5 + c] == "1":
					# the patch's UVs run bottom-up on the model, so rows are drawn upside down
					var px := 30 - 7 * s / 2 + (c + 1) * s
					var py := 34 - 7 * s / 2 + (6 - r) * s
					img.fill_rect(Rect2i(px, py, s, s), Color8(120, 30, 26, 0) if suit == "red" else Color8(28, 52, 120, 0))
	_patch.set_shader_parameter("tex", ImageTexture.create_from_image(img))


# the robot's eyes: "green", "red" or "off"
func set_robot_eyes(state: String) -> void:
	if look != "robot":
		return
	for m in _mats:
		var t = m.get_shader_parameter("tex")
		if t is Texture2D and String(t.resource_path).contains("robot_face"):
			m.set_shader_parameter("tex", load("res://assets/chars/robot_face_%s.png" % state))


func set_colour(c: Vector3i) -> void:
	colour = c
	var col := Color(c.x / 9.0, c.y / 9.0, c.z / 9.0)
	for m in _mats:
		m.set_shader_parameter("player_color", col)


func _rest(name: String) -> Transform3D:
	return skel.get_bone_global_rest(_b[name])


func _rest_arm(side: String) -> Dictionary:
	var up := _rest("UpperArm." + side)
	var lo := _rest("LowerArm." + side)
	var hand := _rest("Hand." + side)
	var idx := _rest("Index." + side)
	var mid := _rest("Middle." + side)
	var th := _rest("Thumb." + side)
	var d := {}
	d.s = up.origin
	d.e = lo.origin
	d.w = hand.origin
	d.a = up.origin.distance_to(lo.origin)
	d.b = lo.origin.distance_to(hand.origin)
	d.up_basis = up.basis
	d.lo_basis = lo.basis
	d.hand_basis = hand.basis
	# the hand's rest frame: fingers' direction and the palm's facing (toward the body)
	var f := ((idx.origin + mid.origin) * 0.5 - hand.origin).normalized()
	var p := Vector3(-signf(hand.origin.x), 0.0, 0.0)
	p = (p - f * p.dot(f)).normalized()
	d.frame = _frame(f, p)
	d.palm = (hand.origin + idx.origin + mid.origin) / 3.0 - hand.origin
	d.out = signf(hand.origin.x)
	# finger bend axes: each finger is a chain of segments (knuckles) that all bend the same way
	for fn in FINGERS:
		var base := _rest(fn + "." + side)
		var dir := (base.origin - hand.origin).normalized() if fn == "Thumb" else f
		var axis := dir.cross(p).normalized()
		var segs := []
		for bn in FINGERS[fn]:
			var bname: String = bn + "." + side
			if not _b.has(bname):
				continue
			var fr := _rest(bname)
			segs.append([_b[bname], skel.get_bone_rest(_b[bname]).basis.get_rotation_quaternion(), (fr.basis.inverse() * axis).normalized()])
		d[fn] = segs
	# the index fingertip, in the last segment's own space (for typing)
	var i2 := _rest("Index2." + side)
	var i3 := _rest("Index3." + side)
	var tip := i3.origin + (i3.origin - i2.origin)
	d.index_tip_local = i3.affine_inverse() * tip
	return d


func _frame(f: Vector3, p: Vector3) -> Basis:
	return Basis(f, p, f.cross(p))


# head: the camera's transform. lhand/rhand: palm transforms (palm centre, controller rotation).
# curls: Vector3(index, middle, thumb) 0..1 for each hand.
func drive(head: Transform3D, lhand: Transform3D, rhand: Transform3D, lcurl: Vector3, rcurl: Vector3) -> void:
	if skel == null or limp:
		return
	# body: turns with the head (yaw only), hangs so the eyes sit at the camera
	var fwd := -head.basis.z
	fwd.y = 0.0
	if fwd.length() < 0.01:
		fwd = head.basis.y * -1.0
		fwd.y = 0.0
	var head_yaw := atan2(-fwd.x, -fwd.z)
	var now := Time.get_ticks_msec()
	var dt := clampf((now - _last_drive) / 1000.0, 0.0, 0.1)
	_last_drive = now
	if is_nan(_body_yaw):
		_body_yaw = head_yaw
	var diff := wrapf(head_yaw - _body_yaw, -PI, PI)
	# the head can turn 35 degrees on its own; past that the body is pulled round, eased so it lags a bit
	var excess := diff - clampf(diff, -0.61, 0.61)
	_body_yaw += excess * (1.0 - exp(-dt * 6.0)) + diff * (1.0 - exp(-dt * 0.8))
	var b := Basis(Vector3.UP, _body_yaw)
	var eye_world_off := b * (_k * EYE)
	global_transform = Transform3D(b, head.origin - eye_world_off)

	var to_skel := skel.global_transform.affine_inverse()
	var rot := to_skel.basis.orthonormalized()

	# head looks where the camera looks
	var hi: int = _b["Head"]
	var hr := skel.get_bone_global_rest(hi)
	var rel := rot * head.basis.orthonormalized()          # camera rotation in skeleton space
	var body_rot := rot * b                                 # body yaw in skeleton space
	var look := rel * body_rot.inverse()
	var hb := look * hr.basis
	if hide_head:
		hb = hb.scaled_local(Vector3.ONE * 0.001)
	skel.set_bone_global_pose(hi, Transform3D(hb, hr.origin))

	_drive_arm("L", to_skel * lhand, lcurl)
	_drive_arm("R", to_skel * rhand, rcurl)


func _drive_arm(side: String, palm: Transform3D, curl: Vector3) -> void:
	var d: Dictionary = _arm[side]
	# the paw's palm faces away from the controller's buttons, fingers forward along it:
	# hold the controller buttons-up and the paw lies flat on the floor
	var f: Vector3 = (palm.basis * Vector3(0, 0, -1)).normalized()
	var p: Vector3 = (palm.basis * PALM_FACING).normalized()
	p = (p - f * p.dot(f)).normalized()
	var r := _frame(f, p) * (d.frame as Basis).inverse()
	r = r.orthonormalized()
	var wrist: Vector3 = palm.origin - r * (d.palm as Vector3)

	# two-bone IK: shoulder -> elbow -> wrist, elbow pointing down, back and out
	var s: Vector3 = d.s
	var a: float = d.a
	var bl: float = d.b
	var to_w := wrist - s
	var dist := clampf(to_w.length(), absf(a - bl) + 0.001, a + bl - 0.001)
	var dir := to_w.normalized() if to_w.length() > 1e-5 else Vector3.DOWN
	var pole := Vector3(d.out * 0.6, -1.0, -0.6)
	var n := pole - dir * pole.dot(dir)
	if n.length() < 1e-4:
		n = Vector3(0, 0, -1) - dir * dir.z * -1.0
	n = n.normalized()
	var ca := clampf((a * a + dist * dist - bl * bl) / (2.0 * a * dist), -1.0, 1.0)
	var elbow := s + dir * (a * ca) + n * (a * sqrt(1.0 - ca * ca))
	var w2 := s + dir * dist

	var rest_up: Vector3 = (d.e - d.s).normalized()
	var q_up := Quaternion(rest_up, (elbow - s).normalized())
	var up_basis := Basis(q_up) * (d.up_basis as Basis)
	skel.set_bone_global_pose(_b["UpperArm." + side], Transform3D(up_basis, s))
	var rest_lo: Vector3 = Basis(q_up) * (d.w - d.e).normalized()
	var q_lo := Quaternion(rest_lo.normalized(), (w2 - elbow).normalized())
	var lo_basis := Basis(q_lo) * Basis(q_up) * (d.lo_basis as Basis)
	skel.set_bone_global_pose(_b["LowerArm." + side], Transform3D(lo_basis, elbow))
	skel.set_bone_global_pose(_b["Hand." + side], Transform3D(r * (d.hand_basis as Basis), w2))

	# fingers: every knuckle bends, so they curl into a fist
	var amounts := {"Index": curl.x, "Middle": curl.y, "Thumb": curl.z}
	for fn in amounts:
		var segs: Array = d[fn]
		for i in segs.size():
			var seg: Array = segs[i]
			var ang: float = amounts[fn] * BEND[fn][mini(i, BEND[fn].size() - 1)]
			skel.set_bone_pose_rotation(seg[0], seg[1] * Quaternion(seg[2], ang))


# world position of the index finger's tip (for typing on the Monkey OS keyboard)
func index_tip(side: String) -> Vector3:
	if skel == null:
		return Vector3.ZERO
	var g := skel.global_transform * skel.get_bone_global_pose(_b["Index3." + side])
	return g * (_arm[side].index_tip_local as Vector3)


# ---------------------------------------------------------------- suits and faces

# hide and seek: "red" (seeker) or "blue" (hider)
func set_suit(c: String) -> void:
	suit = c
	if _fur and look == "player":
		_fur.set_shader_parameter("tex", load("res://assets/chars/suit_%s.png" % c))
		set_letter(letter)


# "normal", "scared" or "dead". Each face is a picture in assets/ape (face_scared_tint.png,
# face_dead_tint.png); until those are drawn, dead shows the eyes shut and scared the normal face.
func set_face(mode: String) -> void:
	face_mode = mode
	if _face == null:
		return
	var path := "res://assets/ape/face_%s_tint.png" % mode
	if mode != "normal" and ResourceLoader.exists(path):
		_face.set_shader_parameter("tex", load(path))
	elif mode == "dead":
		_face.set_shader_parameter("tex", BLINK_TEX[3])
	else:
		_face.set_shader_parameter("tex", BLINK_TEX[0])


# ---------------------------------------------------------------- stab wounds

const WOUND_BONES := ["Body", "Head", "UpperArm.L", "LowerArm.L", "UpperArm.R", "LowerArm.R"]
var _wound_mat: StandardMaterial3D


# a red hole where the knife went in, blood running down from it and a spray of drops.
# at: the point that was hit (world); dir: which way the knife was going
func add_wound(at: Vector3, dir: Vector3) -> void:
	if skel == null:
		return
	var best := ""
	var bd := INF
	for bn in WOUND_BONES:
		var g := skel.global_transform * skel.get_bone_global_pose(_b[bn])
		var d := g.origin.distance_to(at)
		if d < bd:
			bd = d
			best = bn
	var att := BoneAttachment3D.new()
	att.bone_name = best
	skel.add_child(att)
	var bone_g := skel.global_transform * skel.get_bone_global_pose(_b[best])
	var n := -dir.normalized() if dir.length() > 0.01 else Vector3.BACK
	var up := Vector3.UP if absf(n.y) < 0.9 else Vector3.FORWARD
	var w := Transform3D(Basis.looking_at(-n, up), at + n * 0.012)
	var wound := MeshInstance3D.new()
	wound.mesh = _wound_mesh()
	wound.material_override = _blood_mat()
	att.add_child(wound)
	wound.global_transform = w
	# drips: thin strips that run down from the hole over a few seconds
	for k in 3:
		var drip := MeshInstance3D.new()
		drip.mesh = _drip_mesh(0.006 + 0.004 * randf())
		drip.material_override = _blood_mat()
		att.add_child(drip)
		var side := w.basis.x * randf_range(-0.025, 0.025)
		drip.global_transform = Transform3D(Basis.looking_at(-n, Vector3.UP), at + n * 0.014 + side)
		drip.scale = Vector3(1, 0.01, 1)
		var tw := create_tween()
		tw.tween_interval(0.15 * k)
		tw.tween_property(drip, "scale", Vector3(1, randf_range(0.6, 1.0), 1), randf_range(1.5, 3.0))
	# a burst of drops
	var p := CPUParticles3D.new()
	p.one_shot = true
	p.amount = 18
	p.lifetime = 0.7
	p.explosiveness = 0.9
	p.direction = n
	p.spread = 35.0
	p.initial_velocity_min = 0.8
	p.initial_velocity_max = 1.8
	p.gravity = Vector3(0, -9.8, 0)
	p.scale_amount_min = 0.5
	p.scale_amount_max = 1.0
	var q := QuadMesh.new()
	q.size = Vector2(0.018, 0.018)
	p.mesh = q
	var pm := _blood_mat().duplicate()
	pm.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	p.material_override = pm
	get_parent().add_child(p)
	p.global_position = at
	p.emitting = true
	get_tree().create_timer(1.5).timeout.connect(p.queue_free)


func _blood_mat() -> StandardMaterial3D:
	if _wound_mat == null:
		_wound_mat = StandardMaterial3D.new()
		_wound_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		_wound_mat.vertex_color_use_as_albedo = true
		_wound_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	return _wound_mat


# a ragged red ring with a dark hole in the middle, facing -Z
func _wound_mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var sides := 9
	var outer := []
	var inner := []
	for i in sides:
		var a := TAU * i / sides
		outer.append(Vector3(cos(a), sin(a), 0) * 0.03 * randf_range(0.75, 1.25))
		inner.append(Vector3(cos(a + 0.2), sin(a + 0.2), 0) * 0.011 * randf_range(0.8, 1.2))
	var red := Color(0.62, 0.04, 0.04)
	var dark := Color(0.22, 0.0, 0.01)
	for i in sides:
		var j := (i + 1) % sides
		for v in [[Vector3.ZERO, dark], [inner[j], dark], [inner[i], dark],
				[inner[i], red], [inner[j], red], [outer[i], red], [outer[i], red], [inner[j], red], [outer[j], red]]:
			st.set_color(v[1])
			st.add_vertex(v[0])
	return st.commit()


# a drip: a strip hanging 8 cm down from the top, a little wider at the bottom
func _drip_mesh(wd: float) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var col := Color(0.55, 0.03, 0.03)
	var pts := [Vector3(-wd, 0, 0), Vector3(wd, 0, 0), Vector3(wd * 1.4, -0.08, 0), Vector3(-wd * 1.4, -0.08, 0), Vector3(0, -0.095, 0)]
	for t in [[0, 1, 2], [0, 2, 3], [3, 2, 4]]:
		for k in t:
			st.set_color(col)
			st.add_vertex(pts[k])
	return st.commit()


# ---------------------------------------------------------------- going limp (a ragdoll)
# Eleven points (hips, neck, top of the head, and shoulder, elbow, wrist and fingertips on each side)
# held at their distances by sticks, falling under gravity and bumping off the map. The bones follow.

const RAG := ["hip", "neck", "top", "sL", "eL", "wL", "tL", "sR", "eR", "wR", "tR"]
const STICKS := [["hip", "neck"], ["hip", "sL"], ["hip", "sR"], ["neck", "sL"], ["neck", "sR"], ["sL", "sR"],
	["neck", "top"], ["top", "sL"], ["top", "sR"], ["sL", "eL"], ["eL", "wL"], ["wL", "tL"],
	["sR", "eR"], ["eR", "wR"], ["wR", "tR"], ["hip", "top"]]
var _rp := {}          # point -> world position
var _rprev := {}
var _rlen := []
var _rest_pts := {}    # point -> rest position in skeleton space
var _rest_g := {}      # bone -> rest global transform in skeleton space
var _settle := 0.0
var _pool: MeshInstance3D
var _limp_t := 0.0
var _thud: AudioStreamPlayer3D
var _thud_at := -10.0
var _thuds := 0


func _bone_pt(bn: String, local := Vector3.ZERO) -> Vector3:
	return skel.global_transform * (skel.get_bone_global_pose(_b[bn]) * local)


func _rest_pt(bn: String, local := Vector3.ZERO) -> Vector3:
	return skel.get_bone_global_rest(_b[bn]) * local


func go_limp(push: Vector3) -> void:
	if limp or skel == null:
		return
	limp = true
	set_face("dead")
	var tip := Vector3(0, 0.03, 0)
	var top := Vector3(0, 0.2, 0)
	var src := {"hip": ["Body", Vector3.ZERO], "neck": ["Head", Vector3.ZERO], "top": ["Head", top],
		"sL": ["UpperArm.L", Vector3.ZERO], "eL": ["LowerArm.L", Vector3.ZERO], "wL": ["Hand.L", Vector3.ZERO], "tL": ["Middle3.L", tip],
		"sR": ["UpperArm.R", Vector3.ZERO], "eR": ["LowerArm.R", Vector3.ZERO], "wR": ["Hand.R", Vector3.ZERO], "tR": ["Middle3.R", tip]}
	for k in RAG:
		_rp[k] = _bone_pt(src[k][0], src[k][1])
		_rest_pts[k] = _rest_pt(src[k][0], src[k][1])
		# a shove: the hit point goes most, the feet least
		_rprev[k] = _rp[k] - push * (1.0 / 60.0) * (0.6 if k == "hip" else 1.0)
	for bn in _b:
		_rest_g[bn] = skel.get_bone_global_rest(_b[bn])
	_rlen.clear()
	for st in STICKS:
		_rlen.append((_rp[st[0]] as Vector3).distance_to(_rp[st[1]]))
	_settle = 0.0
	set_physics_process(true)


func _physics_process(delta: float) -> void:
	if not limp or _settle > 2.5:
		return
	var space := get_world_3d().direct_space_state
	var q := PhysicsRayQueryParameters3D.new()
	q.collision_mask = 1
	var moved := 0.0
	for k in RAG:
		var p: Vector3 = _rp[k]
		var v: Vector3 = (p - _rprev[k]) * 0.985
		_rprev[k] = p
		var np := p + v + Vector3(0, -9.8, 0) * delta * delta
		q.from = p
		q.to = np + (np - p).normalized() * 0.04
		var hit := space.intersect_ray(q)
		if hit:
			np = hit.position + hit.normal * 0.04
			_rprev[k] = np - (v - hit.normal * v.dot(hit.normal)) * 0.5     # friction
			if k == "hip" or k == "neck":
				_body_hits(hit.position, v.length() / delta)
		_rp[k] = np
		moved += v.length()
	for it in 6:
		for i in STICKS.size():
			var a: String = STICKS[i][0]
			var b: String = STICKS[i][1]
			var d: Vector3 = _rp[b] - _rp[a]
			var l := d.length()
			if l < 1e-5:
				continue
			var corr: Vector3 = d * (0.5 * (l - _rlen[i]) / l)
			_rp[a] += corr
			_rp[b] -= corr
	_settle = _settle + delta if moved < 0.06 else 0.0
	_pose_from_points()
	_bleed(delta)


# the body hitting the floor: a thud, louder the harder it lands; a few at most as it settles
func _body_hits(at: Vector3, speed: float) -> void:
	var now := Time.get_ticks_msec() / 1000.0
	if speed < 1.2 or now - _thud_at < 0.35 or _thuds >= 3:
		return
	_thud_at = now
	_thuds += 1
	if _thud == null:
		_thud = AudioStreamPlayer3D.new()
		_thud.bus = "SFX"
		_thud.unit_size = 4.0
		add_child(_thud)
	_thud.stream = load("res://assets/sfx/body_fall%d.ogg" % (randi() % 3 + 1))
	_thud.volume_db = linear_to_db(clampf(speed / 5.0, 0.25, 1.0))
	_thud.pitch_scale = randf_range(0.9, 1.08)
	_thud.global_position = at
	_thud.play()


func _frame_of(a: Vector3, b: Vector3, side: Vector3) -> Basis:
	var y := (b - a).normalized()
	var z := side.cross(y).normalized()
	var x := y.cross(z).normalized()
	return Basis(x, y, z)


func _pose_from_points() -> void:
	var to_skel := skel.global_transform.affine_inverse()
	var P := {}
	for k in RAG:
		P[k] = to_skel * (_rp[k] as Vector3)
	var R0 := _rest_pts
	# body: from hips to neck, shoulders across
	var body_rot := _frame_of(P.hip, P.neck, P.sL - P.sR) * _frame_of(R0.hip, R0.neck, R0.sL - R0.sR).inverse()
	body_rot = body_rot.orthonormalized()
	skel.set_bone_global_pose(_b["Body"], Transform3D(body_rot * (_rest_g["Body"] as Transform3D).basis, P.hip))
	var head_rot := _frame_of(P.neck, P.top, P.sL - P.sR) * _frame_of(R0.neck, R0.top, R0.sL - R0.sR).inverse()
	skel.set_bone_global_pose(_b["Head"], Transform3D(head_rot.orthonormalized() * (_rest_g["Head"] as Transform3D).basis, P.neck))
	for sd in ["L", "R"]:
		var rot := body_rot
		var chain := [["UpperArm." + sd, "s" + sd, "e" + sd], ["LowerArm." + sd, "e" + sd, "w" + sd], ["Hand." + sd, "w" + sd, "t" + sd]]
		for c in chain:
			var rest_dir: Vector3 = rot * ((R0[c[2]] as Vector3) - (R0[c[1]] as Vector3)).normalized()
			var cur_dir: Vector3 = ((P[c[2]] as Vector3) - (P[c[1]] as Vector3)).normalized()
			rot = Basis(Quaternion(rest_dir, cur_dir)) * rot
			skel.set_bone_global_pose(_b[c[0]], Transform3D(rot * (_rest_g[c[0]] as Transform3D).basis, P[c[1]]))


# a pool of blood spreading on the floor under the body
func _bleed(delta: float) -> void:
	if _pool == null:
		var q := PhysicsRayQueryParameters3D.create(_rp.hip + Vector3.UP * 0.2, _rp.hip + Vector3.DOWN * 2.0, 1)
		var hit := get_world_3d().direct_space_state.intersect_ray(q)
		_limp_t += delta
		if hit.is_empty() or _limp_t < 1.2:
			return
		_pool = MeshInstance3D.new()
		var st := SurfaceTool.new()
		st.begin(Mesh.PRIMITIVE_TRIANGLES)
		var n := 11
		var pts := []
		for i in n:
			var a := TAU * i / n
			pts.append(Vector3(cos(a), 0, sin(a)) * randf_range(0.75, 1.2))
		for i in n:
			for v in [Vector3.ZERO, pts[i], pts[(i + 1) % n]]:
				st.set_color(Color(0.42, 0.02, 0.03))
				st.add_vertex(v)
		_pool.mesh = st.commit()
		_pool.material_override = _blood_mat()
		get_parent().add_child(_pool)
		_pool.global_position = hit.position + hit.normal * 0.006
		_pool.scale = Vector3.ONE * 0.05
		var tw := _pool.create_tween()
		tw.tween_property(_pool, "scale", Vector3.ONE * 0.45 * size, 6.0).set_ease(Tween.EASE_OUT)
