# Suites (see #33 / #34):
#   mix test                  unit tests + request specs (fast; no kernels needed)
#   mix test --include spice  also the kernel-dependent SPICE truth/integration tests
#   mix test --only spice     just those
#
# :spice tests shell out to priv/scripts/*.py against the real NAIF kernels, so
# they need `mix ecto.setup` to have downloaded them. SpiceCase fails fast with
# a clear message if they're missing.
ExUnit.configure(exclude: [:spice])
ExUnit.start()
Ecto.Adapters.SQL.Sandbox.mode(AstroPlayground.Repo, :manual)
