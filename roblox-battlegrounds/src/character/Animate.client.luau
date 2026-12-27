-- Replaces Roblox's default Animate script for this fighter.
-- The floaty walk / run animation itself lives in
-- StarterPlayerScripts > FloatyAnimator (so every player sees it).
-- This script handles the local player's sprint: hold Shift (or tap the
-- Run button on mobile) to run.

local ContextActionService = game:GetService("ContextActionService")
local RunService = game:GetService("RunService")
local Workspace = game:GetService("Workspace")

local character = script.Parent
local humanoid = character:WaitForChild("Humanoid") :: Humanoid

local WALK_SPEED = 16
local RUN_SPEED = 30
local BASE_FOV = 70
local RUN_FOV = 80

local wantRun = false
local mobileToggle = false

local function onRun(_, inputState: Enum.UserInputState, input: InputObject)
	if input.UserInputType == Enum.UserInputType.Touch then
		if inputState == Enum.UserInputState.Begin then
			mobileToggle = not mobileToggle
			wantRun = mobileToggle
		end
	else
		wantRun = inputState == Enum.UserInputState.Begin
	end
	return Enum.ContextActionResult.Pass
end

ContextActionService:BindAction("FloatyRun", onRun, true, Enum.KeyCode.LeftShift, Enum.KeyCode.ButtonL3)
ContextActionService:SetTitle("FloatyRun", "Run")
ContextActionService:SetPosition("FloatyRun", UDim2.new(1, -170, 1, -110))

local conn = RunService.RenderStepped:Connect(function(dt)
	local moving = humanoid.MoveDirection.Magnitude > 0.1
	local target = if wantRun and moving then RUN_SPEED else WALK_SPEED
	-- ease into and out of the run instead of snapping
	local rate = if target > humanoid.WalkSpeed then 6 else 10
	humanoid.WalkSpeed += (target - humanoid.WalkSpeed) * (1 - math.exp(-rate * dt))

	local cam = Workspace.CurrentCamera
	if cam then
		local runAmount = math.clamp((humanoid.WalkSpeed - WALK_SPEED) / (RUN_SPEED - WALK_SPEED), 0, 1)
		local fov = BASE_FOV + (RUN_FOV - BASE_FOV) * runAmount
		cam.FieldOfView += (fov - cam.FieldOfView) * (1 - math.exp(-8 * dt))
	end
end)

humanoid.Died:Connect(function()
	conn:Disconnect()
	ContextActionService:UnbindAction("FloatyRun")
	local cam = Workspace.CurrentCamera
	if cam then
		cam.FieldOfView = BASE_FOV
	end
end)
