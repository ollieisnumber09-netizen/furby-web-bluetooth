-- FloatyRig: the "floaty" fighter look.
--  * Removes the arms and legs and floats square hands and chunky feet next
--    to the body, coloured like your avatar's hands and feet. R6 and R15.
--  * Removes your hats and hair and gives you rigged, big swoopy hair.
-- Server calls FloatyRig.apply(character). The client animator
-- (FloatyAnimator) drives every motor this creates.

local CollectionService = game:GetService("CollectionService")

local FloatyRig = {}

FloatyRig.TAG = "FloatyFighter"

-- change these to restyle
FloatyRig.HAIR_COLOR = Color3.fromRGB(250, 200, 70)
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
-- Big smooth swoopy hair: a round cap plus chunky tufts made of overlapping
-- rounded segments, joined by Motor6Ds so the client animator flops them.

-- Each tuft: base position on the head (head space, -Z is the face),
-- rest direction (pitch, yaw, roll in degrees), segments, segment length,
-- thickness, and how much each later segment curls (pitch, roll in degrees).
local TUFTS = {
	-- big front swoop: rises up, then curls forward over the forehead
	{ pos = Vector3.new(0.05, 0.62, 0), rot = Vector3.new(20, 0, -6), segs = 6, len = 0.36, thick = 0.62, curl = Vector2.new(-26, 0) },
	-- two smaller swoops beside it
	{ pos = Vector3.new(-0.28, 0.58, 0.12), rot = Vector3.new(28, 0, 18), segs = 4, len = 0.32, thick = 0.5, curl = Vector2.new(-26, 4) },
	{ pos = Vector3.new(0.32, 0.56, 0.18), rot = Vector3.new(32, 0, -22), segs = 3, len = 0.3, thick = 0.44, curl = Vector2.new(-22, -4) },
	-- soft tufts at the back
	{ pos = Vector3.new(-0.22, 0.25, 0.55), rot = Vector3.new(130, 0, 12), segs = 2, len = 0.3, thick = 0.42, curl = Vector2.new(18, 0) },
	{ pos = Vector3.new(0.24, 0.25, 0.55), rot = Vector3.new(130, 0, -12), segs = 2, len = 0.3, thick = 0.42, curl = Vector2.new(18, 0) },
}

local function blob(name: string, size: Vector3): BasePart
	local p = newPart(name, size, FloatyRig.HAIR_COLOR)
	local mesh = Instance.new("SpecialMesh")
	mesh.MeshType = Enum.MeshType.Sphere
	mesh.Parent = p
	return p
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

	local cap = blob("Cap", Vector3.new(1.32, 0.62, 1.32) * s)
	cap.Parent = hair
	local capJoint = Instance.new("Motor6D")
	capJoint.Name = "HairCap"
	capJoint.Part0 = head
	capJoint.Part1 = cap
	capJoint.C0 = CFrame.new(0, 0.42 * s, 0.08 * s)
	capJoint.Parent = cap

	for t, tuft in TUFTS do
		local prev: BasePart = head
		local prevLen = 0
		for i = 1, tuft.segs do
			local k = 1 - (i - 1) * 0.18
			local len = tuft.len * s * (1 - 0.1 * (i - 1))
			local thick = tuft.thick * k * s
			local seg = blob(("Tuft%d_%d"):format(t, i), Vector3.new(thick, len * 1.5, thick * 0.75))
			seg.Parent = hair
			local rest: CFrame
			if i == 1 then
				rest = CFrame.new(tuft.pos * s)
					* CFrame.Angles(math.rad(tuft.rot.X), math.rad(tuft.rot.Y), math.rad(tuft.rot.Z))
			else
				-- overlap the previous segment heavily so the tuft looks smooth
				rest = CFrame.new(0, prevLen * 0.22, 0) * CFrame.Angles(math.rad(tuft.curl.X), 0, math.rad(tuft.curl.Y))
			end
			local m = Instance.new("Motor6D")
			m.Name = "HairJoint"
			m.Part0 = prev
			m.Part1 = seg
			m.C0 = rest
			m.C1 = CFrame.new(0, -len * 0.45, 0)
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
		elseif d:IsA("Accessory") and d.Name ~= "FloatyHairAccessory" and isHatOrHair(d) then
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

	-- your own hair: put an Accessory named "FloatyHairAccessory" in
	-- ReplicatedStorage and it's used instead of the built-in hair
	local custom = game:GetService("ReplicatedStorage"):FindFirstChild("FloatyHairAccessory")
	if custom and custom:IsA("Accessory") then
		if not character:FindFirstChild("FloatyHairAccessory") then
			local built = character:FindFirstChild("FloatyHair")
			if built then
				built:Destroy()
			end
			humanoid:AddAccessory(custom:Clone())
		end
		return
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
