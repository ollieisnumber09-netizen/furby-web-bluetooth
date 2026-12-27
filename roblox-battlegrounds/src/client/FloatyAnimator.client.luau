-- FloatyAnimator: procedural walk / run / jump animation for floaty
-- fighters (floating gloves and shoes, no arms or legs).
-- Runs on every client and animates every floaty character it can see,
-- so no animation uploads are needed and everyone sees the same thing.

local CollectionService = game:GetService("CollectionService")
local RunService = game:GetService("RunService")
local Debris = game:GetService("Debris")
local Workspace = game:GetService("Workspace")

local FloatyRig = require(game:GetService("ReplicatedStorage"):WaitForChild("Shared"):WaitForChild("FloatyRig"))

local WALK_SPEED = 16
local RUN_SPEED = 30
local TAU = math.pi * 2
local EFFECT_RANGE = 150

type HairJoint = {
	motor: Motor6D,
	rest: CFrame,
	depth: number,
	tuft: number,
	ax: number, -- pitch angle
	az: number, -- roll angle
	vx: number,
	vz: number,
}

type Rig = {
	character: Model,
	humanoid: Humanoid,
	root: BasePart,
	rootJoint: Motor6D?,
	rootBase: CFrame,
	handL: Motor6D,
	handR: Motor6D,
	footL: Motor6D,
	footR: Motor6D,
	trails: { [string]: Trail },
	hair: { HairJoint },
	hairScan: number,
	headVel: Vector3,
	headPos: Vector3?,
	headAccel: Vector3,
	-- smoothed state
	phase: number,
	speed: number,
	air: number,
	land: number,
	wasAir: boolean,
	lastCosL: number,
	lastCosR: number,
	time: number,
	cur: { [string]: CFrame },
	bob: number,
}

local rigs: { [Model]: Rig } = {}

local function damp(rate: number, dt: number): number
	return 1 - math.exp(-rate * dt)
end

local function lerp(a: number, b: number, t: number): number
	return a + (b - a) * t
end

local function clamp01(x: number): number
	return math.clamp(x, 0, 1)
end

local function makeTrail(hand: BasePart): Trail
	local half = math.max(hand.Size.Y, 0.4) * 0.5
	local a0 = Instance.new("Attachment")
	a0.Name = "FloatyTrailTop"
	a0.Position = Vector3.new(0, half, 0)
	a0.Parent = hand
	local a1 = Instance.new("Attachment")
	a1.Name = "FloatyTrailBottom"
	a1.Position = Vector3.new(0, -half, 0)
	a1.Parent = hand
	local t = Instance.new("Trail")
	t.Attachment0 = a0
	t.Attachment1 = a1
	t.Lifetime = 0.18
	t.MinLength = 0.05
	t.FaceCamera = true
	t.Color = ColorSequence.new(Color3.fromRGB(255, 255, 255))
	t.Transparency = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 0.35),
		NumberSequenceKeypoint.new(1, 1),
	})
	t.WidthScale = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 1),
		NumberSequenceKeypoint.new(1, 0.2),
	})
	t.LightEmission = 0.3
	t.Enabled = false
	t.Parent = hand
	return t
end

-- keeps a trail on whatever part the motor currently floats
local function trailFor(rig: any, key: string, motor: Motor6D): Trail?
	local part = motor.Part1
	if not part then
		return nil
	end
	local t = rig.trails[key]
	if t and t.Parent == part then
		return t
	end
	if t then
		t:Destroy()
	end
	t = makeTrail(part)
	rig.trails[key] = t
	return t
end

local function dustPuff(position: Vector3, size: number)
	local p = Instance.new("Part")
	p.Shape = Enum.PartType.Ball
	p.Anchored = true
	p.CanCollide = false
	p.CanQuery = false
	p.CanTouch = false
	p.CastShadow = false
	p.Material = Enum.Material.SmoothPlastic
	p.Color = Color3.fromRGB(215, 205, 190)
	p.Transparency = 0.35
	p.Size = Vector3.one * 0.4 * size
	p.CFrame = CFrame.new(position)
	p.Parent = Workspace.CurrentCamera
	local start = os.clock()
	local conn
	conn = RunService.RenderStepped:Connect(function()
		local k = (os.clock() - start) / 0.35
		if k >= 1 or not p.Parent then
			conn:Disconnect()
			p:Destroy()
			return
		end
		local e = 1 - (1 - k) ^ 3
		p.Size = Vector3.one * lerp(0.4, 1.6, e) * size
		p.Transparency = lerp(0.35, 1, k)
		p.CFrame = CFrame.new(position + Vector3.new(0, 0.4 * e * size, 0))
	end)
	Debris:AddItem(p, 1)
end

local function setup(character: Model)
	if rigs[character] then
		return
	end
	local humanoid = character:WaitForChild("Humanoid", 10) :: Humanoid?
	local root = character:WaitForChild("HumanoidRootPart", 10) :: BasePart?
	if not humanoid or not root then
		return
	end
	local handL = root:WaitForChild("FloatyHandL", 10) :: Motor6D?
	local handR = root:WaitForChild("FloatyHandR", 10) :: Motor6D?
	local footL = root:WaitForChild("FloatyFootL", 10) :: Motor6D?
	local footR = root:WaitForChild("FloatyFootR", 10) :: Motor6D?
	if not (handL and handR and footL and footR) then
		return
	end

	local rootJoint: Motor6D? = nil
	if humanoid.RigType == Enum.HumanoidRigType.R6 then
		rootJoint = root:FindFirstChild("RootJoint") :: Motor6D?
	else
		local lower = character:WaitForChild("LowerTorso", 5)
		rootJoint = lower and lower:FindFirstChild("Root") :: Motor6D?
	end


	rigs[character] = {
		character = character,
		humanoid = humanoid,
		root = root,
		rootJoint = rootJoint,
		rootBase = rootJoint and rootJoint.C0 or CFrame.identity,
		handL = handL,
		handR = handR,
		footL = footL,
		footR = footR,
		trails = {},
		hair = {},
		hairScan = 0,
		headVel = Vector3.zero,
		headPos = nil,
		headAccel = Vector3.zero,
		phase = 0,
		speed = 0,
		air = 0,
		land = 0,
		bob = 0,
		wasAir = false,
		lastCosL = 1,
		lastCosR = -1,
		time = math.random() * 10,
		cur = {
			handL = handL.C0,
			handR = handR.C0,
			footL = footL.C0,
			footR = footR.C0,
			body = CFrame.identity,
		},
	}
end

local function teardown(character: Model)
	local rig = rigs[character]
	if rig then
		for _, t in rig.trails do
			t:Destroy()
		end
		rigs[character] = nil
	end
end

-- Gait notes (from the reference run cycle):
--  * feet take huge strides; the back foot kicks up high, toe pointing down,
--    the front foot reaches forward, toe up. Both feet are in the air at the
--    wide poses when running, and pass close together under the body.
--  * fists sit around chest height and swing wide front-to-back; at the
--    passing pose they tuck in low and close to the body.
--  * the body is highest at the wide poses and dips at the passing pose.

local function footTarget(
	side: number, -- -1 left, 1 right
	phase: number,
	walk: number,
	run: number,
	air: number,
	land: number,
	dir: Vector3,
	ground: number,
	footHalf: number,
	scale: number
): CFrame
	local s = math.sin(phase) -- +1 = this foot fully forward, -1 = fully back
	local c = math.cos(phase) -- > 0 while this foot swings forward
	local amp = lerp(1.1, 2.0, run) * walk * scale
	-- lift while swinging forward, plus a big back kick when running
	local lift = math.max(0, c) * lerp(0.45, 0.8, run) * walk * scale
		+ math.max(0, -s) ^ 1.5 * lerp(0.1, 1.1, run) * walk * scale
		+ math.max(0, s) * 0.35 * run * scale
	local step = dir * (s * amp)
	local spread = lerp(0.5, 0.32, walk) + land * 0.25
	local pos = Vector3.new(side * spread * scale, ground + footHalf + lift, 0) + step
	-- toe up in front, toe down behind (strong when running)
	local pitch = s * lerp(0.4, 1.0, run) * walk
	local airPos = Vector3.new(side * 0.55 * scale, ground + footHalf + 0.9 * scale, side * 0.45 * scale)
	pos = pos:Lerp(airPos, air)
	pitch = lerp(pitch, side * 0.5, air)
	pos += Vector3.new(0, -land * 0.1 * scale, 0)
	return CFrame.new(pos) * CFrame.Angles(pitch, -side * 0.06, 0)
end

local function handTarget(
	side: number,
	phase: number, -- phase of the foot on the SAME side
	walk: number,
	run: number,
	air: number,
	land: number,
	t: number,
	dir: Vector3,
	scale: number
): CFrame
	local s = math.sin(phase)
	local wide = math.abs(s) -- 1 at the wide poses, 0 at the passing pose
	local swingAmp = lerp(0.9, 1.6, run) * walk * scale
	local idleBob = math.sin(t * 2.4 + side) * 0.12 * scale * (1 - walk)
	local idleSway = math.sin(t * 1.2 + side * 0.7) * 0.06 * scale * (1 - walk)

	-- idle: fists floating beside the chest
	local x = side * 1.55 * scale
	local y = 0.15 * scale + idleBob
	-- moving: wide at the extremes, tucked in close and low when passing
	x = lerp(x, side * lerp(0.95, 1.6, wide) * scale, walk)
	y = lerp(y, (lerp(-0.45, 0.35, wide) + 0.2 * run) * scale, walk)
	-- hands swing opposite to the foot on the same side
	local pos = Vector3.new(x + idleSway, y, 0) + dir * (-s * swingAmp)

	local airPos = Vector3.new(side * 1.9 * scale, 1.0 * scale, -0.2 * scale)
	pos = pos:Lerp(airPos, air)
	pos += Vector3.new(side * land * 0.35 * scale, -land * 0.35 * scale, 0)

	local roll = side * 0.6 * air
	local pitch = -s * 0.6 * walk
	return CFrame.new(pos) * CFrame.Angles(pitch, 0, roll)
end

-- floppy hair: each tuft is a spring that lags behind the head's motion
local function updateHair(rig: any, dt: number, bounce: number)
	local character = rig.character
	rig.hairScan -= dt
	if rig.hairScan <= 0 then
		rig.hairScan = 1
		local hairModel = character:FindFirstChild("FloatyHair")
		local list = {}
		if hairModel then
			for _, m in hairModel:GetDescendants() do
				if m:IsA("Motor6D") and m.Name == "HairJoint" then
					local rest = m:GetAttribute("RestC0")
					if typeof(rest) == "CFrame" then
						local existing
						for _, j in rig.hair do
							if j.motor == m then
								existing = j
								break
							end
						end
						table.insert(list, existing or {
							motor = m,
							rest = rest,
							depth = m:GetAttribute("Depth") or 1,
							tuft = m:GetAttribute("Tuft") or 1,
							ax = 0, az = 0, vx = 0, vz = 0,
						})
					end
				end
			end
		end
		rig.hair = list
	end
	if #rig.hair == 0 then
		-- custom hair accessory: bounce and lean the whole thing
		local acc = character:FindFirstChild("FloatyHairAccessory")
		local handle = acc and acc:FindFirstChild("Handle")
		local weld = handle and handle:FindFirstChild("AccessoryWeld") :: Weld?
		if weld then
			if not rig.accRest then
				rig.accRest = weld.C0
				rig.accAx, rig.accVx = 0, 0
			end
			local root = rig.root
			local localVel = root.CFrame:VectorToObjectSpace(root.AssemblyLinearVelocity)
			local target = math.clamp(-localVel.Z * 0.01 + bounce * 0.12, -0.35, 0.35)
			rig.accVx += ((target - rig.accAx) * 120 - rig.accVx * 9) * dt
			rig.accAx += rig.accVx * dt
			weld.C0 = rig.accRest * CFrame.new(0, bounce * 0.06, 0) * CFrame.Angles(rig.accAx, 0, 0)
		end
		return
	end

	local head = character:FindFirstChild("Head") :: BasePart?
	if not head then
		return
	end
	local pos = head.Position
	if rig.headPos and dt > 0 then
		local v = (pos - rig.headPos) / dt
		local a = (v - rig.headVel) / dt
		rig.headVel = rig.headVel:Lerp(v, damp(25, dt))
		rig.headAccel = rig.headAccel:Lerp(a, damp(12, dt))
	end
	rig.headPos = pos
	-- acceleration and velocity in head space (hair trails behind motion)
	local accel = head.CFrame:VectorToObjectSpace(rig.headAccel)
	local vel = head.CFrame:VectorToObjectSpace(rig.headVel)

	for _, j in rig.hair do
		local d = j.depth
		local flex = 0.3 + 0.12 * d
		-- moving forward (-Z) pushes hair back (+pitch tips toward +Z)
		local tx = math.clamp((-vel.Z * 0.018 - accel.Z * 0.004 - accel.Y * 0.004 + bounce * 0.25) * flex, -0.6, 0.6)
		local tz = math.clamp((vel.X * 0.015 + accel.X * 0.004) * flex, -0.5, 0.5)
		-- gentle idle sway
		tx += math.sin(rig.time * 1.7 + j.tuft) * 0.04 * d
		tz += math.sin(rig.time * 1.3 + j.tuft * 2) * 0.04 * d
		local k, c = 120, 9
		j.vx += ((tx - j.ax) * k - j.vx * c) * dt
		j.vz += ((tz - j.az) * k - j.vz * c) * dt
		j.ax += j.vx * dt
		j.az += j.vz * dt
		if j.motor.Parent then
			j.motor.C0 = j.rest * CFrame.Angles(j.ax, 0, j.az)
		end
	end
end

local function step(dt: number)
	dt = math.min(dt, 1 / 20)
	local camPos = Workspace.CurrentCamera and Workspace.CurrentCamera.CFrame.Position or Vector3.zero

	for character, rig in rigs do
		if not character.Parent or not rig.root.Parent or rig.humanoid.Health <= 0 then
			if not character.Parent then
				teardown(character)
			end
			continue
		end

		local root = rig.root
		local hum = rig.humanoid
		local scale = root.Size.Y / 2
		local ground = FloatyRig.groundOffset(hum, root)
		rig.time += dt

		local vel = root.AssemblyLinearVelocity
		local flat = Vector3.new(vel.X, 0, vel.Z)
		local speed = flat.Magnitude
		rig.speed = lerp(rig.speed, speed, damp(10, dt))

		local state = hum:GetState()
		local inAir = state == Enum.HumanoidStateType.Freefall
			or state == Enum.HumanoidStateType.Jumping
			or hum.FloorMaterial == Enum.Material.Air
		rig.air = lerp(rig.air, inAir and 1 or 0, damp(inAir and 12 or 20, dt))

		-- landing squash
		if rig.wasAir and not inAir then
			rig.land = math.clamp(-vel.Y / 60 + 0.4, 0.4, 1)
			if (root.Position - camPos).Magnitude < EFFECT_RANGE then
				dustPuff(root.Position + Vector3.new(-0.5, ground, 0), scale * 1.2)
				dustPuff(root.Position + Vector3.new(0.5, ground, 0), scale * 1.2)
			end
		end
		rig.wasAir = inAir
		rig.land = lerp(rig.land, 0, damp(9, dt))

		local walk = clamp01(rig.speed / WALK_SPEED) * (1 - rig.air)
		local run = clamp01((rig.speed - (WALK_SPEED + 2)) / (RUN_SPEED - WALK_SPEED - 4)) * (1 - rig.air)

		-- one full cycle = two steps
		local stride = lerp(7.5, 12, run) * scale
		rig.phase = (rig.phase + dt * TAU * (rig.speed / stride)) % TAU
		if rig.speed < 0.5 then
			-- settle feet back to neutral when standing
			local target = math.floor(rig.phase / math.pi + 0.5) * math.pi
			rig.phase = lerp(rig.phase, target, damp(6, dt)) % TAU
		end

		-- direction of travel in the character's local space
		local localVel = root.CFrame:VectorToObjectSpace(flat)
		local dir = if localVel.Magnitude > 1 then Vector3.new(localVel.X, 0, localVel.Z).Unit else Vector3.new(0, 0, -1)

		-- bouncy body: highest at the wide stride poses, sharp dip as the feet pass
		local wideAmt = math.abs(math.sin(rig.phase)) ^ 0.6
		rig.bob = ((wideAmt - 0.55) * 2 * lerp(0.22, 0.42, run) * walk
			- rig.land * 0.45
			+ math.sin(rig.time * 2.2) * 0.07 * (1 - walk)) * scale
		local halfL = rig.footL.Part1 and rig.footL.Part1.Size.Y / 2 or 0.3 * scale
		local halfR = rig.footR.Part1 and rig.footR.Part1.Size.Y / 2 or 0.3 * scale
		local targets = {
			footL = footTarget(-1, rig.phase, walk, run, rig.air, rig.land, dir, ground, halfL, scale),
			footR = footTarget(1, rig.phase + math.pi, walk, run, rig.air, rig.land, dir, ground, halfR, scale),
			handL = handTarget(-1, rig.phase, walk, run, rig.air, rig.land, rig.time, dir, scale),
			handR = handTarget(1, rig.phase + math.pi, walk, run, rig.air, rig.land, rig.time, dir, scale),
		}

		local handLift = CFrame.new(0, rig.bob * 1.1, 0)
		targets.handL = handLift * targets.handL
		targets.handR = handLift * targets.handR

		local a = damp(22, dt)
		for name, target in targets do
			local c = rig.cur[name]:Lerp(target, a)
			rig.cur[name] = c
			-- these are our own motors, so C0 is writable and never reset
			;(rig :: any)[name].C0 = c
		end

		-- body: bob, lean forward when running, sway, lean into turns
		if rig.rootJoint then
			local bob = rig.bob
			local lean = -(0.06 * walk + 0.2 * run) + rig.air * 0.08
			local turn = math.clamp(root.AssemblyAngularVelocity.Y * -0.025, -0.25, 0.25) * walk
			local sway = math.sin(rig.phase) * 0.05 * walk
			local twist = math.sin(rig.phase) * lerp(0.08, 0.15, run) * walk
			local body = CFrame.new(0, bob, 0) * CFrame.Angles(lean, twist, sway + turn)
			rig.cur.body = rig.cur.body:Lerp(body, damp(26, dt))
			-- Root joint C0 is read-only on avatars, so drive it through Transform.
			-- body is in the root part's space; convert it into the joint's frame.
			rig.rootJoint.Transform = rig.rootBase:Inverse() * rig.cur.body * rig.rootBase
		end

		-- effects only near the camera
		local near = (root.Position - camPos).Magnitude < EFFECT_RANGE
		for key, motor in { handL = rig.handL, handR = rig.handR } do
			local t = trailFor(rig, key, motor)
			if t then
				t.Enabled = near and run > 0.6
			end
		end
		if near then
			updateHair(rig, dt, -math.cos(rig.phase * 2) * walk)
		end
		local cL = math.cos(rig.phase)
		local cR = math.cos(rig.phase + math.pi)
		if near and run > 0.4 then
			if rig.lastCosL > 0 and cL <= 0 then
				local p = rig.footL.Part1
				if p then
					dustPuff(p.Position - Vector3.new(0, p.Size.Y / 2, 0), scale * run)
				end
			end
			if rig.lastCosR > 0 and cR <= 0 then
				local p = rig.footR.Part1
				if p then
					dustPuff(p.Position - Vector3.new(0, p.Size.Y / 2, 0), scale * run)
				end
			end
		end
		rig.lastCosL = cL
		rig.lastCosR = cR
	end
end

CollectionService:GetInstanceAddedSignal(FloatyRig.TAG):Connect(function(inst)
	if inst:IsA("Model") then
		task.spawn(setup, inst)
	end
end)
CollectionService:GetInstanceRemovedSignal(FloatyRig.TAG):Connect(function(inst)
	if inst:IsA("Model") then
		teardown(inst)
	end
end)
for _, inst in CollectionService:GetTagged(FloatyRig.TAG) do
	if inst:IsA("Model") then
		task.spawn(setup, inst)
	end
end

-- PreSimulation runs after Roblox's Animator has written joint Transforms,
-- so what we set here is what gets shown (RenderStepped gets overwritten).
RunService.PreSimulation:Connect(function(dt)
	-- never let one bad frame spam errors every frame
	local ok, err = pcall(step, dt)
	if not ok then
		warn("[FloatyAnimator] stopped animating after an error:", err)
		table.clear(rigs)
	end
end)
