import argparse

import mod_dir
import cli
import naif

epi = '\n'.join([
  'Outputs JSON: {"x", "y", "z", "dx", "dy", "dz"}, the state of TARGET',
  'relative to OBSERVER. Units are km and km/s.',
  'See modules/cli.py for the error contract.',
])

parser = argparse.ArgumentParser(
  formatter_class=argparse.RawDescriptionHelpFormatter,
  description='Get the state vector of a target body relative to an observer.',
  epilog=epi
)
parser.add_argument('date', help='a UTC date')
parser.add_argument('observer', help='observing body/barycenter (name or NAIF id)')
parser.add_argument('target', help='target body/barycenter (name or NAIF id)')
parser.add_argument('--frame', default='ECLIPJ2000', help='frame of reference')
parser.add_argument('--abcorr', default='LT+S',
                    choices=['NONE', 'LT', 'LT+S', 'CN', 'CN+S', 'XLT', 'XLT+S', 'XCN', 'XCN+S'],
                    help='aberration correction')
args = parser.parse_args()


def compute():
  s = naif.get_state( args.date, args.observer, args.target, args.frame, args.abcorr )
  return { 'x': s[0], 'y': s[1], 'z': s[2], 'dx': s[3], 'dy': s[4], 'dz': s[5] }


if __name__ == '__main__':
  cli.run(compute)
