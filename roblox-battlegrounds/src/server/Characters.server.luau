-- Gives every player the floaty (no arms, no legs) rig when they spawn.
-- Later this is where character select will decide which fighter you get.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local FloatyRig = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("FloatyRig"))

local function onCharacter(character: Model)
	FloatyRig.apply(character)
end

local function onPlayer(player: Player)
	player.CharacterAdded:Connect(onCharacter)
	if player.Character then
		task.spawn(onCharacter, player.Character)
	end
end

Players.PlayerAdded:Connect(onPlayer)
for _, p in Players:GetPlayers() do
	onPlayer(p)
end
