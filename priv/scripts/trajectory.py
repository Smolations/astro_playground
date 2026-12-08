import argparse

import mod_dir
import cli
import naif

epi = '\n'.join([
  'Outputs JSON: { observer, target, frame, abcorr, units, count, clamped, samples }',
  'where each sample is { et, x, y, z, vx, vy, vz }.',
  '',
  'Positions are km and velocities km/s, in the given frame, relative to the',
  'observer. Use a barycenter as the observer for physically correct orbits.',
  'See modules/cli.py for the error contract.',
])

parser = argparse.ArgumentParser(
  formatter_class=argparse.RawDescriptionHelpFormatter,
  description='Sample a body trajectory (state vectors) over a time window.',
  epilog=epi,
)
parser.add_argument('observer', help='observing body/barycenter (name or NAIF id)')
parser.add_argument('target', help='orbiting body (name or NAIF id)')
parser.add_argument('start', help='UTC start date')
parser.add_argument('stop', help='UTC stop date')
parser.add_argument('--steps', type=int, default=200, help='number of samples')
parser.add_argument('--frame', default='J2000', help='reference frame')
parser.add_argument('--abcorr', default='NONE', help='aberration correction')
parser.add_argument('--close', action='store_true',
                    help='trim to exactly one revolution for a seamless loop')
parser.add_argument('--clamp', action='store_true',
                    help='trim the window to the loaded kernels\' coverage instead of failing')

args = parser.parse_args()

def compute():
  return naif.trajectory(
    args.observer, args.target, args.start, args.stop,
    args.steps, args.frame, args.abcorr, args.close, args.clamp,
  )


if __name__ == '__main__':
  # A body or window without ephemeris coverage is a SPICE error (exit 3,
  # JSON error) rather than a traceback. See modules/cli.py.
  cli.run(compute)
