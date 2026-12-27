-- FloatyRig: the "floaty" fighter look.
--  * Removes the arms and legs and floats square hands and chunky feet next
--    to the body, coloured like your avatar's hands and feet. R6 and R15.
--  * Removes your hats and hair and gives you rigged, low-poly spiky hair.
-- Server calls FloatyRig.apply(character). The client animator
-- (FloatyAnimator) drives every motor this creates.

local CollectionService = game:GetService("CollectionService")

local FloatyRig = {}

FloatyRig.TAG = "FloatyFighter"

-- change these to restyle
FloatyRig.HAIR_COLOR = Color3.fromRGB(240, 150, 40)
FloatyRig.HAND_SIZE = Vector3.new(0.8, 0.8, 0.8)
FloatyRig.FOOT_SIZE = Vector3.new(0.85, 0.75, 1.3)

local HIDE = {
	-- R6
	["Left Arm"] = true, ["Right Arm"] = true, ["Left Leg"] = true, ["Right Leg"] = true,
	-- R15
	LeftUpperArm = true, LeftLowerArm = true, LeftHand = true,
	RightUpperArm = true, RightLowerArm = true, RightHand = true,
	LeftUpperLeg = true, LeftLowerLeg = true, LeftFoot = true,
	RightUpperLeg = true, RightLowerLeg = true, RightFoot = true,
}

-- floating piece -> { R15 part to copy colour from, R6 part to copy colour from }
local FLOAT_PARTS = {
	FloatyHandL = { "LeftHand", "Left Arm" },
	FloatyHandR = { "RightHand", "Right Arm" },
	FloatyFootL = { "LeftFoot", "Left Leg" },
	FloatyFootR = { "RightFoot", "Right Leg" },
}

local function hidePart(part: BasePart)
	part.Transparency = 1
	part.CanCollide = false
	part.CanQuery = false
	part.CanTouch = false
	part.Massless = true
	for _, d in part:GetDescendants() do
		if d:IsA("Decal") or d:IsA("Texture") then
			d.Transparency = 1
		end
	end
end

local function isHatOrHair(acc: Accessory): boolean
	local ok, kind = pcall(function()
		return acc.AccessoryType
	end)
	if ok and (kind == Enum.AccessoryType.Hat or kind == Enum.AccessoryType.Hair) then
		return true
	end
	local handle = acc:FindFirstChild("Handle")
	if handle then
		return handle:FindFirstChild("HatAttachment") ~= nil or handle:FindFirstChild("HairAttachment") ~= nil
	end
	return false
end

local function newPart(name: string, size: Vector3, color: Color3, wedge: boolean?): BasePart
	local p: BasePart = if wedge then Instance.new("WedgePart") else Instance.new("Part")
	p.Name = name
	p.Size = size
	p.Color = color
	p.Material = Enum.Material.SmoothPlastic
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	p.CanCollide = false
	p.CanQuery = false
	p.CanTouch = false
	p.Massless = true
	return p
end

local function fix(a: BasePart, b: BasePart, c0: CFrame)
	local w = Instance.new("Weld")
	w.Part0 = a
	w.Part1 = b
	w.C0 = c0
	w.Parent = b
end

function FloatyRig.groundOffset(humanoid: Humanoid, root: BasePart): number
	if humanoid.RigType == Enum.HumanoidRigType.R6 then
		return -(root.Size.Y / 2 + 2)
	end
	return -(root.Size.Y / 2 + humanoid.HipHeight)
end

-- Hair --------------------------------------------------------------------
-- Low-poly hair: a blocky cap plus chunky spikes. Each spike segment is two
-- wedges back to back (a triangular blade), joined by Motor6Ds so the
-- client animator can flop them around.

-- Each tuft: base position on the head (head space, -Z is the face),
-- rest direction (pitch, yaw, roll in degrees), segments, length, width, depth.
local TUFTS = {
	-- three big spikes swept up and back
	{ pos = Vector3.new(-0.3, 0.6, 0), rot = Vector3.new(35, 0, 28), segs = 3, len = 0.6, w = 0.45, d = 0.5 },
	{ pos = Vector3.new(0, 0.66, 0.1), rot = Vector3.new(28, 0, 0), segs = 3, len = 0.75, w = 0.5, d = 0.55 },
	{ pos = Vector3.new(0.3, 0.6, 0), rot = Vector3.new(35, 0, -28), segs = 3, len = 0.6, w = 0.45, d = 0.5 },
	-- short fringe spikes over the forehead
	{ pos = Vector3.new(-0.35, 0.6, -0.5), rot = Vector3.new(-130, 0, 15), segs = 1, len = 0.32, w = 0.35, d = 0.3 },
	{ pos = Vector3.new(0, 0.62, -0.52), rot = Vector3.new(-135, 0, 0), segs = 1, len = 0.36, w = 0.38, d = 0.32 },
	{ pos = Vector3.new(0.35, 0.6, -0.5), rot = Vector3.new(-130, 0, -15), segs = 1, len = 0.32, w = 0.35, d = 0.3 },
	-- spikes down the back
	{ pos = Vector3.new(-0.3, 0.35, 0.55), rot = Vector3.new(140, 0, 15), segs = 2, len = 0.45, w = 0.4, d = 0.36 },
	{ pos = Vector3.new(0.3, 0.35, 0.55), rot = Vector3.new(140, 0, -15), segs = 2, len = 0.45, w = 0.4, d = 0.36 },
	-- side spikes
	{ pos = Vector3.new(-0.62, 0.35, 0), rot = Vector3.new(0, 0, 115), segs = 2, len = 0.38, w = 0.32, d = 0.38 },
	{ pos = Vector3.new(0.62, 0.35, 0), rot = Vector3.new(0, 0, -115), segs = 2, len = 0.38, w = 0.32, d = 0.38 },
}

-- a triangular blade along +Y, ridge on top: two wedges with flat backs touching
local function blade(name: string, w: number, len: number, d: number): BasePart
	local front = newPart(name, Vector3.new(w, len, d / 2), FloatyRig.HAIR_COLOR, true)
	local back = newPart(name .. "B", Vector3.new(w, len, d / 2), FloatyRig.HAIR_COLOR, true)
	back.Parent = front
	-- a wedge's flat face is its +Z side; mirror the second wedge onto it
	fix(front, back, CFrame.new(0, 0, d / 2) * CFrame.Angles(0, math.pi, 0))
	return front
end

local function buildHair(character: Model, head: BasePart)
	local old = character:FindFirstChild("FloatyHair")
	if old then
		old:Destroy()
	end
	local s = head.Size.Y / 1.2 -- 1.2 = default R15 head height
	if head.Size.X > head.Size.Y * 1.5 then
		s = 1 -- R6 head (2x1x1)
	end

	local hair = Instance.new("Model")
	hair.Name = "FloatyHair"

	-- blocky cap with sloped front and back
	local cap = newPart("Cap", Vector3.new(1.3, 0.42, 1.0) * s, FloatyRig.HAIR_COLOR)
	cap.Parent = hair
	local capJoint = Instance.new("Motor6D")
	capJoint.Name = "HairCap"
	capJoint.Part0 = head
	capJoint.Part1 = cap
	capJoint.C0 = CFrame.new(0, 0.5 * s, 0.05 * s)
	capJoint.Parent = cap
	local frontSlope = newPart("CapFront", Vector3.new(1.3, 0.42, 0.3) * s, FloatyRig.HAIR_COLOR, true)
	frontSlope.Parent = cap
	fix(cap, frontSlope, CFrame.new(0, 0, -0.65 * s))
	local backSlope = newPart("CapBack", Vector3.new(1.3, 0.8, 0.35) * s, FloatyRig.HAIR_COLOR, true)
	backSlope.Parent = cap
	fix(cap, backSlope, CFrame.new(0, -0.19 * s, 0.67 * s) * CFrame.Angles(0, math.pi, 0))

	for t, tuft in TUFTS do
		local prev: BasePart = head
		local prevLen = 0
		for i = 1, tuft.segs do
			local k = 1 - (i - 1) * 0.28
			local len = tuft.len * s * (1 - 0.12 * (i - 1))
			local depth = tuft.d * k * s
			local seg = blade(("Tuft%d_%d"):format(t, i), tuft.w * k * s, len, depth)
			seg.Parent = hair
			local rest: CFrame
			if i == 1 then
				rest = CFrame.new(tuft.pos * s)
					* CFrame.Angles(math.rad(tuft.rot.X), math.rad(tuft.rot.Y), math.rad(tuft.rot.Z))
			else
				-- continue from near the tip of the previous segment, curling a bit more
				rest = CFrame.new(0, prevLen * 0.4, 0)
					* CFrame.Angles(math.rad(tuft.rot.X) * 0.3, 0, math.rad(tuft.rot.Z) * 0.3)
			end
			local m = Instance.new("Motor6D")
			m.Name = "HairJoint"
			m.Part0 = prev
			m.Part1 = seg
			m.C0 = rest
			-- pivot at the bottom of the blade, on the seam between the two wedges
			m.C1 = CFrame.new(0, -len / 2, depth / 4)
			m:SetAttribute("RestC0", rest)
			m:SetAttribute("Tuft", t)
			m:SetAttribute("Depth", i)
			m.Parent = seg
			prev = seg
			prevLen = len
		end
	end

	hair.Parent = character
end

-- Limbs -------------------------------------------------------------------

local function getMotor(root: BasePart, name: string, c0: CFrame): Motor6D
	local m = root:FindFirstChild(name) :: Motor6D?
	if not m then
		m = Instance.new("Motor6D")
		m.Name = name
		m.C0 = c0
		m.Parent = root
	end
	return m :: Motor6D
end

-- (Re)binds everything. Safe to call many times: avatar appearance loads
-- after spawn and swaps body parts, hats and sometimes the head.
local function bind(character: Model)
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	local root = character:FindFirstChild("HumanoidRootPart") :: BasePart?
	if not humanoid or not root then
		return
	end
	local scale = root.Size.Y / 2
	local ground = FloatyRig.groundOffset(humanoid, root)
	local isR6 = humanoid.RigType == Enum.HumanoidRigType.R6

	for _, d in character:GetDescendants() do
		if d:IsA("BasePart") and HIDE[d.Name] then
			hidePart(d)
		elseif d:IsA("Accessory") and isHatOrHair(d) then
			d:Destroy()
		end
	end

	local footHalf = FloatyRig.FOOT_SIZE.Y / 2
	local defaults = {
		FloatyHandL = CFrame.new(-1.6 * scale, 0.2 * scale, 0),
		FloatyHandR = CFrame.new(1.6 * scale, 0.2 * scale, 0),
		FloatyFootL = CFrame.new(-0.55 * scale, ground + footHalf * scale, 0),
		FloatyFootR = CFrame.new(0.55 * scale, ground + footHalf * scale, 0),
	}

	for motorName, sources in FLOAT_PARTS do
		local source = character:FindFirstChild(if isR6 then sources[2] else sources[1]) :: BasePart?
		local isFoot = motorName:find("Foot") ~= nil
		local part = character:FindFirstChild(motorName .. "Part") :: BasePart?
		if not part then
			local size = (if isFoot then FloatyRig.FOOT_SIZE else FloatyRig.HAND_SIZE) * scale
			local p = newPart(motorName .. "Part", size, Color3.fromRGB(240, 200, 160))
			p.CFrame = root.CFrame * defaults[motorName]
			p.Parent = character
			part = p
		end
		if part then
			if source then
				part.Color = source.Color
			end
			local m = getMotor(root, motorName, defaults[motorName])
			if m.Part0 ~= root then
				m.Part0 = root
			end
			if m.Part1 ~= part then
				m.Part1 = part
			end
		end
	end

	local head = character:FindFirstChild("Head") :: BasePart?
	if head then
		local hair = character:FindFirstChild("FloatyHair")
		local cap = hair and hair:FindFirstChild("Cap")
		local capJoint = cap and cap:FindFirstChild("HairCap") :: Motor6D?
		if not capJoint or capJoint.Part0 ~= head then
			buildHair(character, head)
		end
	end
end

function FloatyRig.apply(character: Model)
	if CollectionService:HasTag(character, FloatyRig.TAG) then
		return
	end
	local humanoid = character:WaitForChild("Humanoid", 10)
	local root = character:WaitForChild("HumanoidRootPart", 10)
	if not humanoid or not root then
		return
	end

	bind(character)

	local queued = false
	local function rebindSoon()
		if queued then
			return
		end
		queued = true
		task.defer(function()
			queued = false
			if character.Parent then
				bind(character)
			end
		end)
	end
	character.DescendantAdded:Connect(function(d)
		if (d:IsA("BasePart") and (HIDE[d.Name] or d.Name == "Head")) or d:IsA("Accessory") then
			rebindSoon()
		end
	end)
	-- belt and braces for slow avatar loads
	task.delay(1, rebindSoon)
	task.delay(3, rebindSoon)

	character:SetAttribute("Fighter", "Floaty")
	CollectionService:AddTag(character, FloatyRig.TAG)
end

return FloatyRig
