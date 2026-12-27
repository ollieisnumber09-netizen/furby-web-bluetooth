-- FloatyRig: the "floaty" fighter look.
--  * Removes the upper/lower arms and legs and floats your avatar's own
--    hands and feet next to the body (R15). R6 avatars get small cut-down
--    hand and foot blocks in their arm/leg colours.
--  * Removes your hats and hair and gives you rigged, floppy cartoon hair.
-- Server calls FloatyRig.apply(character). The client animator
-- (FloatyAnimator) drives every motor this creates.

local CollectionService = game:GetService("CollectionService")

local FloatyRig = {}

FloatyRig.TAG = "FloatyFighter"

-- change this to recolour the hair
FloatyRig.HAIR_COLOR = Color3.fromRGB(240, 150, 40)

local HIDE = {
	-- R6
	["Left Arm"] = true, ["Right Arm"] = true, ["Left Leg"] = true, ["Right Leg"] = true,
	-- R15 (hands and feet stay visible, they float)
	LeftUpperArm = true, LeftLowerArm = true, RightUpperArm = true, RightLowerArm = true,
	LeftUpperLeg = true, LeftLowerLeg = true, RightUpperLeg = true, RightLowerLeg = true,
}

-- R15 joints that would pin the hands/feet to the (hidden) arms and legs
local PIN_JOINTS = { LeftWrist = true, RightWrist = true, LeftAnkle = true, RightAnkle = true }

-- motor name -> R15 part name
local FLOAT_PARTS = {
	FloatyHandL = "LeftHand",
	FloatyHandR = "RightHand",
	FloatyFootL = "LeftFoot",
	FloatyFootR = "RightFoot",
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

local function newPart(name: string, size: Vector3, color: Color3): Part
	local p = Instance.new("Part")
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

function FloatyRig.groundOffset(humanoid: Humanoid, root: BasePart): number
	if humanoid.RigType == Enum.HumanoidRigType.R6 then
		return -(root.Size.Y / 2 + 2)
	end
	return -(root.Size.Y / 2 + humanoid.HipHeight)
end

-- Hair --------------------------------------------------------------------

-- Each tuft: base position on the head (head space, -Z is the face),
-- rest direction (pitch, yaw, roll in degrees), segment count, length, thickness.
local TUFTS = {
	-- two big floppy tufts on top
	{ pos = Vector3.new(-0.18, 0.55, 0.05), rot = Vector3.new(-25, 0, 18), segs = 4, len = 0.55, thick = 0.42 },
	{ pos = Vector3.new(0.2, 0.55, 0.12), rot = Vector3.new(-35, 0, -14), segs = 4, len = 0.6, thick = 0.44 },
	-- fringe spikes over the forehead
	{ pos = Vector3.new(-0.32, 0.45, -0.38), rot = Vector3.new(-70, 0, 25), segs = 2, len = 0.38, thick = 0.3 },
	{ pos = Vector3.new(0, 0.5, -0.42), rot = Vector3.new(-78, 0, 0), segs = 2, len = 0.42, thick = 0.32 },
	{ pos = Vector3.new(0.32, 0.45, -0.38), rot = Vector3.new(-70, 0, -25), segs = 2, len = 0.38, thick = 0.3 },
	-- spikes out the back
	{ pos = Vector3.new(-0.28, 0.35, 0.42), rot = Vector3.new(70, 0, 20), segs = 2, len = 0.4, thick = 0.3 },
	{ pos = Vector3.new(0.28, 0.35, 0.42), rot = Vector3.new(70, 0, -20), segs = 2, len = 0.4, thick = 0.3 },
	{ pos = Vector3.new(0, 0.2, 0.5), rot = Vector3.new(95, 0, 0), segs = 2, len = 0.35, thick = 0.28 },
}

local function ellipsoid(name: string, size: Vector3): Part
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

	local cap = ellipsoid("Cap", Vector3.new(1.22, 0.6, 1.25) * s)
	cap.Parent = hair
	local capWeld = Instance.new("Motor6D")
	capWeld.Name = "HairCap"
	capWeld.Part0 = head
	capWeld.Part1 = cap
	capWeld.C0 = CFrame.new(0, 0.42 * s, 0.05 * s)
	capWeld.Parent = cap

	for t, tuft in TUFTS do
		local prev: BasePart = head
		local prevLen = 0
		for i = 1, tuft.segs do
			local k = 1 - (i - 1) / (tuft.segs + 0.5)
			local len = tuft.len * s * (1 - 0.1 * (i - 1))
			local seg = ellipsoid(("Tuft%d_%d"):format(t, i), Vector3.new(tuft.thick * k, len * 1.25, tuft.thick * k) * s)
			seg.Parent = hair
			local rest: CFrame
			if i == 1 then
				rest = CFrame.new(tuft.pos * s)
					* CFrame.Angles(math.rad(tuft.rot.X), math.rad(tuft.rot.Y), math.rad(tuft.rot.Z))
			else
				-- continue from the tip of the previous segment, curling a little more
				rest = CFrame.new(0, prevLen / 2, 0) * CFrame.Angles(math.rad(tuft.rot.X) * 0.25, 0, math.rad(tuft.rot.Z) * 0.25)
			end
			local m = Instance.new("Motor6D")
			m.Name = "HairJoint"
			m.Part0 = prev
			m.Part1 = seg
			m.C0 = rest
			m.C1 = CFrame.new(0, -len / 2, 0)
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

local function r6Piece(name: string, isFoot: boolean, color: Color3, scale: number): Part
	if isFoot then
		return newPart(name, Vector3.new(0.85, 0.55, 1.15) * scale, color)
	end
	return newPart(name, Vector3.new(0.8, 0.8, 0.8) * scale, color)
end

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
		elseif d:IsA("Motor6D") and PIN_JOINTS[d.Name] then
			-- disable rather than destroy, so Roblox doesn't rebuild them
			if d.Enabled then
				d.Enabled = false
			end
		elseif d:IsA("Accessory") and isHatOrHair(d) then
			d:Destroy()
		end
	end

	local defaults = {
		FloatyHandL = CFrame.new(-1.6 * scale, 0.2 * scale, 0),
		FloatyHandR = CFrame.new(1.6 * scale, 0.2 * scale, 0),
		FloatyFootL = CFrame.new(-0.55 * scale, ground + 0.3 * scale, 0),
		FloatyFootR = CFrame.new(0.55 * scale, ground + 0.3 * scale, 0),
	}

	for motorName, partName in FLOAT_PARTS do
		local part: BasePart? = nil
		if isR6 then
			part = character:FindFirstChild(motorName .. "Part") :: BasePart?
			if not part then
				local limb = character:FindFirstChild(
					if motorName == "FloatyHandL" then "Left Arm"
					elseif motorName == "FloatyHandR" then "Right Arm"
					elseif motorName == "FloatyFootL" then "Left Leg"
					else "Right Leg"
				) :: BasePart?
				local color = if limb then limb.Color else Color3.fromRGB(240, 200, 160)
				local p = r6Piece(motorName .. "Part", partName:find("Foot") ~= nil, color, scale)
				p.CFrame = root.CFrame * defaults[motorName]
				p.Parent = character
				part = p
			end
		else
			part = character:FindFirstChild(partName) :: BasePart?
		end
		if part then
			part.CanCollide = false
			part.Massless = true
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
		if (d:IsA("BasePart") and (HIDE[d.Name] or d.Name == "Head" or d.Name:find("Hand") or d.Name:find("Foot")))
			or (d:IsA("Motor6D") and PIN_JOINTS[d.Name] and d.Enabled)
			or d:IsA("Accessory")
		then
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
