# You: the VR rig (headset + two controllers) with arm movement.
# Gorilla Tag movement: your hands push you around, and sweeping them fast makes you run.
extends XROrigin3D

const ApeAvatar := preload("res://scripts/ape_avatar.gd")

# feel: the numbers Gilla ships with (read from its game files), on top of the Gorilla Tag movement
const VELOCITY_LIMIT := 0.4        # slower than this and a hand push doesn't fling you
const JUMP_MULTIPLIER := 1.25
const MAX_JUMP_SPEED := 7.5
const GRAVITY := 7.6
const TERMINAL_SPEED := 25.0
const VELOCITY_HISTORY := 8        # frames averaged for your speed
const MAX_ARM_LENGTH := 1.5
const UNSTICK_DISTANCE := 1.0
const HAND_RADIUS := 0.035
const SLIDE_TWO_HANDS := 0.03      # how much a hand slides along a surface while both hands are down
const SLIDE_ONE_HAND := 0.001
const PRECISION := 0.995
const GROUND_FRICTION := 3.0       # body sliding on the floor with no hands down
const HEAD_RADIUS := 0.16
const BODY_LENGTH := 0.45     # your body hangs this far under your head and bumps into things
const WORLD := 1
# palm centre in each controller's space: on the side away from the buttons, where the paw lies
const LEFT_PALM := Vector3(0.0, -0.03, 0.02)
const RIGHT_PALM := Vector3(0.0, -0.03, 0.02)

class Hand:
	var pos := Vector3.ZERO
	var normal := Vector3.ZERO
	var touching := false

var cam: XRCamera3D
var lc: XRController3D
var rc: XRController3D
var avatar: Node3D
var velocity := Vector3.ZERO
var left := Hand.new()
var right := Hand.new()
var lcurl := Vector3.ZERO
var rcurl := Vector3.ZERO
var frozen := false          # the cookie round: your body stays put, only your hands move

var _vel_history: Array[Vector3] = []
var _vel_index := 0
var _vel_avg := Vector3.ZERO
var _last_pos := Vector3.ZERO
var _ray := PhysicsRayQueryParameters3D.new()
var _init_done := false
var _probe: CharacterBody3D
var _probe_shape := CapsuleShape3D.new()
var _sphere := SphereShape3D.new()
var _q := PhysicsShapeQueryParameters3D.new()
var _taps: Array[AudioStreamPlayer3D] = []      # left, right: the slap of a palm landing
var _tap_at := [-1.0, -1.0]
var _hand_prev := [Vector3.ZERO, Vector3.ZERO]


func _ready() -> void:
	var tap: AudioStream = load("res://assets/sfx/hand_tap.ogg")
	for i in 2:
		var a := AudioStreamPlayer3D.new()
		a.stream = tap
		a.bus = "SFX"
		a.unit_size = 2.0
		a.max_polyphony = 2
		add_child(a)
		_taps.append(a)
	cam = XRCamera3D.new()
	cam.near = 0.05
	cam.far = 200.0
	cam.position = Vector3(0, 1.6, 0)
	add_child(cam)
	lc = XRController3D.new()
	lc.tracker = &"left_hand"
	lc.pose = &"grip"
	lc.position = Vector3(-0.25, 1.0, -0.3)
	add_child(lc)
	rc = XRController3D.new()
	rc.tracker = &"right_hand"
	rc.pose = &"grip"
	rc.position = Vector3(0.25, 1.0, -0.3)
	add_child(rc)

	avatar = ApeAvatar.new()
	avatar.hide_head = true
	get_parent().add_child.call_deferred(avatar)

	# a capsule used only to move the body and push it out of walls
	_probe = CharacterBody3D.new()
	_probe.top_level = true
	_probe.collision_layer = 0
	_probe.collision_mask = WORLD
	_probe.safe_margin = 0.002
	var cs := CollisionShape3D.new()
	cs.shape = _probe_shape
	_probe.add_child(cs)
	add_child(_probe)

	_q.collision_mask = WORLD
	_q.shape = _sphere
	_ray.collision_mask = WORLD
	_vel_history.resize(VELOCITY_HISTORY)
	_vel_history.fill(Vector3.ZERO)


func spawn(at: Vector3) -> void:
	# puts your feet at the spawn point (the camera keeps your real height)
	var head := cam.global_position
	global_position += Vector3(at.x - head.x, at.y - global_position.y, at.z - head.z)
	_reset_motion()


func _reset_motion() -> void:
	velocity = Vector3.ZERO
	_vel_history.fill(Vector3.ZERO)
	_vel_avg = Vector3.ZERO
	_last_pos = global_position
	left.pos = _hand_target(lc, LEFT_PALM)
	right.pos = _hand_target(rc, RIGHT_PALM)
	left.touching = false
	right.touching = false


func _process(delta: float) -> void:
	if not _init_done:
		_reset_motion()
		_init_done = true
	var was_l := left.touching
	var was_r := right.touching
	var dt := clampf(delta, 1.0 / 240.0, 0.05)
	if frozen:
		# your body stays put, but your hands still stop on whatever they touch
		velocity = Vector3.ZERO
		for h in [[left, lc, LEFT_PALM], [right, rc, RIGHT_PALM]]:
			var hand: Hand = h[0]
			var want := _hand_target(h[1], h[2])
			var res := _iterative_cast(hand.pos, HAND_RADIUS, want - hand.pos, true)
			hand.pos = res.end if res.hit else want
			hand.touching = res.hit
	else:
		_locomotion(dt)
		_physics_move(dt)
	# a little buzz and a slap when a hand lands on something
	if left.touching and not was_l:
		lc.trigger_haptic_pulse(&"haptic", 0.0, 0.35, 0.04, 0.0)
		_tap(0, left.pos, delta)
	if right.touching and not was_r:
		rc.trigger_haptic_pulse(&"haptic", 0.0, 0.35, 0.04, 0.0)
		_tap(1, right.pos, delta)
	_hand_prev[0] = left.pos
	_hand_prev[1] = right.pos
	# eased so the fingers bend and straighten smoothly instead of snapping
	var k := 1.0 - exp(-delta * 14.0)
	lcurl = lcurl.lerp(_curl(lc), k)
	rcurl = rcurl.lerp(_curl(rc), k)
	if avatar.is_inside_tree():
		avatar.drive(cam.global_transform, left_palm(), right_palm(), lcurl, rcurl)


func _tap(i: int, at: Vector3, delta: float) -> void:
	var now := Time.get_ticks_msec() / 1000.0
	if now - _tap_at[i] < 0.09:
		return
	_tap_at[i] = now
	var speed: float = (at - _hand_prev[i]).length() / maxf(delta, 0.001)
	var a := _taps[i]
	a.global_position = at
	a.volume_db = linear_to_db(clampf(0.25 + speed / 3.0, 0.25, 1.0)) - 3.0
	a.pitch_scale = randf_range(0.88, 1.12)
	a.play()


func _curl(c: XRController3D) -> Vector3:
	# trigger -> pointer finger, grip -> middle finger, A / X button -> thumb
	var thumb := c.is_button_pressed(&"ax_button")
	return Vector3(c.get_float(&"trigger"), c.get_float(&"grip"), 1.0 if thumb else 0.0)


# where the visible palm is: on the surface while touching, else on the controller
func left_palm() -> Transform3D:
	return Transform3D(lc.global_basis, left.pos)


func right_palm() -> Transform3D:
	return Transform3D(rc.global_basis, right.pos)


func _palm_target(c: XRController3D, off: Vector3) -> Vector3:
	return c.global_transform * off


# the palm, but never further than an arm's length from your head
func _hand_target(c: XRController3D, off: Vector3) -> Vector3:
	var p := _palm_target(c, off)
	var head := cam.global_position
	if p.distance_to(head) > MAX_ARM_LENGTH:
		p = head + (p - head).normalized() * MAX_ARM_LENGTH
	return p


# Gorilla Tag movement (GorillaLocomotion, MIT), run once a frame like the original.
# A hand that touches something drags your body by however far the controller moved past it.
# While a hand is down your speed is measured; push fast enough and that speed becomes your
# velocity, so sweeping your hands keeps feeding you speed and you run.
func _locomotion(dt: float) -> void:
	var l_now := _hand_target(lc, LEFT_PALM)
	var r_now := _hand_target(rc, RIGHT_PALM)
	var nudge := Vector3.DOWN * 2.0 * 9.8 * dt * dt
	var l_hit := false
	var r_hit := false
	var l_first := Vector3.ZERO
	var r_first := Vector3.ZERO

	var res := _iterative_cast(left.pos, HAND_RADIUS, l_now - left.pos + nudge, true)
	if res.hit:
		l_first = (left.pos - l_now) if left.touching else (res.end - l_now)
		velocity = Vector3.ZERO
		l_hit = true
	res = _iterative_cast(right.pos, HAND_RADIUS, r_now - right.pos + nudge, true)
	if res.hit:
		r_first = (right.pos - r_now) if right.touching else (res.end - r_now)
		velocity = Vector3.ZERO
		r_hit = true

	var both := (l_hit or left.touching) and (r_hit or right.touching)
	var move := (l_first + r_first) * 0.5 if both else l_first + r_first
	if move != Vector3.ZERO:
		_move_head(move)
	else:
		_move_head(Vector3.ZERO)   # walked into a wall in real life: push back out

	# where each hand ends up now that the body has moved
	l_now = _hand_target(lc, LEFT_PALM)
	r_now = _hand_target(rc, RIGHT_PALM)
	res = _iterative_cast(left.pos, HAND_RADIUS, l_now - left.pos, not both)
	if res.hit:
		left.pos = res.end
		l_hit = true
	else:
		left.pos = l_now
	res = _iterative_cast(right.pos, HAND_RADIUS, r_now - right.pos, not both)
	if res.hit:
		right.pos = res.end
		r_hit = true
	else:
		right.pos = r_now

	_store_velocity(dt)
	if l_hit or r_hit:
		var speed := _vel_avg.length()
		if speed > VELOCITY_LIMIT:
			if speed * JUMP_MULTIPLIER > MAX_JUMP_SPEED:
				velocity = _vel_avg.normalized() * MAX_JUMP_SPEED
			else:
				velocity = _vel_avg * JUMP_MULTIPLIER

	# a hand stretched far from where it's held lets go (unless a wall is between it and your head)
	var head := cam.global_position
	if l_hit and l_now.distance_to(left.pos) > UNSTICK_DISTANCE \
			and not _sphere_cast(head, HAND_RADIUS * PRECISION, l_now - head, head.distance_to(l_now) - HAND_RADIUS).hit:
		left.pos = l_now
		l_hit = false
	if r_hit and r_now.distance_to(right.pos) > UNSTICK_DISTANCE \
			and not _sphere_cast(head, HAND_RADIUS * PRECISION, r_now - head, head.distance_to(r_now) - HAND_RADIUS).hit:
		right.pos = r_now
		r_hit = false
	left.touching = l_hit
	right.touching = r_hit


func _store_velocity(dt: float) -> void:
	_vel_index = (_vel_index + 1) % VELOCITY_HISTORY
	var oldest := _vel_history[_vel_index]
	var current := (global_position - _last_pos) / dt
	_vel_avg += (current - oldest) / float(VELOCITY_HISTORY)
	_vel_history[_vel_index] = current
	_last_pos = global_position


# the body's own speed: gravity, flying after a push, bumping into walls and sliding on floors
func _physics_move(dt: float) -> void:
	velocity += Vector3.DOWN * GRAVITY * dt
	velocity.y = maxf(velocity.y, -TERMINAL_SPEED)
	var n := _move_head(velocity * dt)
	if n != Vector3.ZERO:
		velocity = velocity.slide(n)
		if n.y > 0.7:
			var keep := clampf(1.0 - GROUND_FRICTION * dt, 0.0, 1.0)
			velocity.x *= keep
			velocity.z *= keep


func _space() -> PhysicsDirectSpaceState3D:
	return get_world_3d().direct_space_state


func _overlaps(p: Vector3, r: float) -> bool:
	_sphere.radius = r
	_q.transform = Transform3D(Basis(), p)
	_q.motion = Vector3.ZERO
	return not _space().intersect_shape(_q, 1).is_empty()


# like Unity's Physics.SphereCast: things the sphere already overlaps at the start are ignored
func _sphere_cast(origin: Vector3, r: float, dir: Vector3, dist: float) -> Dictionary:
	var out := {hit = false, point = Vector3.ZERO, normal = Vector3.ZERO, distance = 0.0}
	if dist <= 1e-6 or dir.length_squared() < 1e-12 or r <= 0.0:
		return out
	dir = dir.normalized()
	if _overlaps(origin, r):
		return out
	_sphere.radius = r
	_q.transform = Transform3D(Basis(), origin)
	_q.motion = dir * dist
	var f := _space().cast_motion(_q)
	if f[1] >= 1.0:
		return out
	_q.transform = Transform3D(Basis(), origin + dir * (f[1] * dist))
	_q.motion = Vector3.ZERO
	var info := _space().get_rest_info(_q)
	out.hit = true
	out.distance = f[0] * dist
	out.normal = info.get("normal", -dir)
	out.point = info.get("point", origin + dir * (out.distance + r))
	return out


func _raycast(origin: Vector3, dir: Vector3, dist: float) -> Dictionary:
	var out := {hit = false, point = Vector3.ZERO, normal = Vector3.ZERO}
	if dist <= 1e-6 or dir.length_squared() < 1e-12:
		return out
	_ray.from = origin
	_ray.to = origin + dir.normalized() * dist
	var r := _space().intersect_ray(_ray)
	if r.is_empty():
		return out
	out.hit = true
	out.point = r.position
	out.normal = r.normal
	return out


# GorillaLocomotion's CollisionsSphereCast: where a sphere moving by "motion" stops, sitting on the surface
func _collisions_cast(start: Vector3, r: float, motion: Vector3, precision: float) -> Dictionary:
	var out := {hit = false, end = Vector3.ZERO, normal = Vector3.ZERO}
	var hit := _sphere_cast(start, r * precision, motion, motion.length() + r * (1.0 - precision))
	if hit.hit:
		var fin: Vector3 = hit.point + hit.normal * r
		out.normal = hit.normal
		var to_fin := fin - start
		var inner := _sphere_cast(start, r * precision * precision, to_fin, to_fin.length() + r * (1.0 - precision * precision))
		if inner.hit:
			fin = start + to_fin.normalized() * maxf(0.0, hit.distance - r * (1.0 - precision * precision))
			out.normal = inner.normal
		else:
			var ray := _raycast(start, to_fin, to_fin.length() + r * precision * precision * 0.999)
			if ray.hit:
				fin = start
				out.normal = ray.normal
		out.hit = true
		out.end = fin
		return out
	var ray := _raycast(start, motion, motion.length() + r * precision * 0.999)
	if ray.hit:
		out.hit = true
		out.end = start
		out.normal = ray.normal
	return out


# GorillaLocomotion's IterativeCollisionSphereCast: hit, then slide a little along the surface
func _iterative_cast(start: Vector3, r: float, motion: Vector3, single_hand: bool) -> Dictionary:
	var out := {hit = false, end = Vector3.ZERO}
	var first := _collisions_cast(start, r * PRECISION, motion, PRECISION)
	if first.hit:
		var first_pos: Vector3 = first.end
		var slip := SLIDE_ONE_HAND if single_hand else SLIDE_TWO_HANDS
		var slide := (start + motion - first_pos).slide(first.normal) * slip
		var second := _collisions_cast(first_pos, r, slide, PRECISION * PRECISION)
		if second.hit:
			out.hit = true
			out.end = second.end
			return out
		var third := _collisions_cast(slide + first_pos, r, start + motion - (slide + first_pos), PRECISION * PRECISION * PRECISION)
		if third.hit:
			out.hit = true
			out.end = third.end
		return out
	if motion.length_squared() > 1e-12:
		var small := _collisions_cast(start, r * PRECISION * 0.66, motion.normalized() * (motion.length() + r * PRECISION * 0.34), PRECISION * 0.66)
		if small.hit:
			out.hit = true
			out.end = start
	return out


# Gorilla Tag style: no legs. Your body hangs under your head and your hands hold you up,
# so you hang at arm's length above the floor and can always reach it.
func _body_length() -> float:
	return BODY_LENGTH


# moves the whole rig so the body travels by delta, sliding along anything it hits; returns the last hit normal
func _move_head(delta: Vector3) -> Vector3:
	var len := _body_length()
	_probe_shape.radius = HEAD_RADIUS
	_probe_shape.height = len + HEAD_RADIUS * 2.0
	_probe.global_transform = Transform3D(Basis(), cam.global_position + Vector3.DOWN * len * 0.5)
	var start := _probe.global_position
	var remaining := delta
	var normal := Vector3.ZERO
	for i in 3:
		var col := _probe.move_and_collide(remaining)
		if col == null:
			break
		normal = col.get_normal()
		remaining = col.get_remainder().slide(normal)
		if remaining.length() < 1e-5:
			break
	var moved := _probe.global_position - start
	if moved != Vector3.ZERO:
		global_position += moved
	return normal
