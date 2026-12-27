; Dino's buttons and moves
; x = light headbutt   y = big headbutt   a = light kick   b = drop kick
; z and c do the same as y and b. s (start) = taunt.

[Remap]
x = x
y = y
z = z
a = a
b = b
c = c
s = s

[Defaults]
command.time = 15
command.buffer.time = 1

;-| Special moves |-----------------------------------------------------
[Command]
name = "StarThrow"
command = ~D, DF, F, x
[Command]
name = "StarThrow"
command = ~D, DF, F, y
[Command]
name = "StarThrow"
command = ~D, DF, F, z

[Command]
name = "EggRoll"
command = ~D, DB, B, a
[Command]
name = "EggRoll"
command = ~D, DB, B, b
[Command]
name = "EggRoll"
command = ~D, DB, B, c

;-| Dashes |-------------------------------------------------------------
[Command]
name = "FF"     ;Required (do not remove)
command = F, F
time = 10

[Command]
name = "BB"     ;Required (do not remove)
command = B, B
time = 10

;-| Buttons |------------------------------------------------------------
[Command]
name = "x"
command = x
time = 1
[Command]
name = "y"
command = y
time = 1
[Command]
name = "z"
command = z
time = 1
[Command]
name = "a"
command = a
time = 1
[Command]
name = "b"
command = b
time = 1
[Command]
name = "c"
command = c
time = 1
[Command]
name = "s"
command = s
time = 1

;-| Held directions |----------------------------------------------------
[Command]
name = "holdfwd" ;Required (do not remove)
command = /$F
time = 1
[Command]
name = "holdback" ;Required (do not remove)
command = /$B
time = 1
[Command]
name = "holdup" ;Required (do not remove)
command = /$U
time = 1
[Command]
name = "holddown" ;Required (do not remove)
command = /$D
time = 1

;=========================================================================
[Statedef -1]

;-| Computer player (when a CPU controls Dino) |-------------------------
[State -1, CPU close]
type = ChangeState
value = ifelse(Random < 400, 200, ifelse(Random < 500, 230, ifelse(Random < 500, 210, 240)))
triggerall = AILevel > 0 && ctrl && StateType = S && MoveType != H
triggerall = P2BodyDist X < 70 && P2StateType != L
trigger1 = Random < AILevel * 15

[State -1, CPU sweep]
type = ChangeState
value = 430
triggerall = AILevel > 0 && ctrl && StateType != A
triggerall = P2BodyDist X < 90 && P2StateType = S
trigger1 = Random < AILevel * 3

[State -1, CPU roll]
type = ChangeState
value = 1100
triggerall = AILevel > 0 && ctrl && StateType = S
triggerall = P2BodyDist X = [120, 380] && P2StateType != L
trigger1 = Random < AILevel * 3

[State -1, CPU star]
type = ChangeState
value = 1000
triggerall = AILevel > 0 && ctrl && StateType = S && NumProjID(1000) = 0
triggerall = P2BodyDist X > 300
trigger1 = Random < AILevel * 4

[State -1, CPU combo]
type = ChangeState
value = ifelse(P2BodyDist X < 120, 210, 1000)
triggerall = AILevel > 0 && MoveHit && NumProjID(1000) = 0
trigger1 = StateNo = 200 && AnimTime < 0
trigger2 = StateNo = 230 && AnimTime < 0

[State -1, CPU air]
type = ChangeState
value = ifelse(Random < 500, 600, 630)
triggerall = AILevel > 0 && ctrl && StateType = A
trigger1 = P2BodyDist X < 90 && Random < AILevel * 20

;-| Specials |-----------------------------------------------------------
[State -1, Star Throw]
type = ChangeState
value = 1000
triggerall = command = "StarThrow" && StateType != A && NumProjID(1000) = 0
trigger1 = ctrl
trigger2 = StateNo = [200, 240] && MoveContact
trigger3 = StateNo = [400, 430] && MoveContact

[State -1, Egg Roll]
type = ChangeState
value = 1100
triggerall = command = "EggRoll" && StateType != A
trigger1 = ctrl
trigger2 = StateNo = [200, 240] && MoveContact
trigger3 = StateNo = [400, 430] && MoveContact

;-| Dashes |-------------------------------------------------------------
[State -1, Run]
type = ChangeState
value = 100
trigger1 = command = "FF" && StateType = S && ctrl

[State -1, Hop back]
type = ChangeState
value = 105
trigger1 = command = "BB" && StateType = S && ctrl

;-| Standing |-----------------------------------------------------------
[State -1, Big Headbutt]
type = ChangeState
value = 210
triggerall = (command = "y" || command = "z") && StateType = S
trigger1 = ctrl
trigger2 = StateNo = 200 && MoveContact
trigger3 = StateNo = 230 && MoveContact

[State -1, Drop Kick]
type = ChangeState
value = 240
triggerall = (command = "b" || command = "c") && StateType = S
trigger1 = ctrl
trigger2 = StateNo = 200 && MoveContact
trigger3 = StateNo = 230 && MoveContact

[State -1, Bonk]
type = ChangeState
value = 200
triggerall = command = "x" && command != "holddown" && StateType = S
trigger1 = ctrl
trigger2 = StateNo = 200 && MoveContact && AnimTime > -6

[State -1, Stub Kick]
type = ChangeState
value = 230
triggerall = command = "a" && command != "holddown" && StateType = S
trigger1 = ctrl

[State -1, Taunt]
type = ChangeState
value = 195
trigger1 = command = "s" && StateType = S && ctrl

;-| Crouching |----------------------------------------------------------
[State -1, Low Bonk]
type = ChangeState
value = 400
triggerall = (command = "x" || command = "y" || command = "z") && command = "holddown"
trigger1 = StateType = C && ctrl

[State -1, Sweep]
type = ChangeState
value = 430
triggerall = (command = "a" || command = "b" || command = "c") && command = "holddown"
trigger1 = StateType = C && ctrl
trigger2 = StateNo = 400 && MoveContact

;-| In the air |---------------------------------------------------------
[State -1, Air Headbutt]
type = ChangeState
value = 600
triggerall = command = "x" || command = "y" || command = "z"
trigger1 = StateType = A && ctrl

[State -1, Air Kick]
type = ChangeState
value = 630
triggerall = command = "a" || command = "b" || command = "c"
trigger1 = StateType = A && ctrl
